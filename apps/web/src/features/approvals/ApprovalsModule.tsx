import { useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import type { RequestRecord } from "@opshub/contracts";
import { ErrorState, LoadingState } from "../../components/feedback";
import { DataTable, type BulkAction } from "../../components/tables/DataTable";
import { Badge, Button, PageHeader, StatusBadge } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { useNow } from "../../hooks/useNow";
import { toRequestError } from "../../lib/api";
import { formatDateTime, shortId, totalQuantity } from "../../lib/format";
import { useSiteRuntime } from "../../runtime/context";
import type { ModuleProps } from "../../runtime/registry";
import { opsApi } from "../../services";
import { useSession } from "../../stores/session";
import { RepairApprovals } from "./RepairApprovals";
import { notify } from "../../stores/toast";

const duration = (ms: number) => {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${Math.floor(minutes / 1440)} days`;
};

function Deadline({ request, now }: { request: RequestRecord; now: number }) {
  if (!request.dueAt) return <span className="text-xs text-muted">No deadline set</span>;
  const left = new Date(request.dueAt).getTime() - now;
  if (left <= 0) return <Badge tone="danger">Overdue by {duration(left)}</Badge>;
  const remind = request.remindAt ? new Date(request.remindAt).getTime() <= now : false;
  return <Badge tone={remind ? "warning" : "success"}>{remind ? "Waiting too long: " : ""}{duration(left)} left</Badge>;
}

export function ApprovalsModule({ page }: ModuleProps) {
  const { siteId, config, permissions } = useSiteRuntime();
  const hasRepairs = config.modules.nodes.some((n) => n.moduleType === "pcb-repair");
  const requests = useAsync(() => opsApi.requests(siteId), [siteId]);
  const [busy, setBusy] = useState<string | null>(null);
  const canDecide = permissions.has("approval:decide");
  const userId = useSession((s) => s.session?.user.id);

  const decide = async (r: RequestRecord, decision: "approved" | "rejected") => {
    setBusy(r.id);
    try {
      const updated = await opsApi.decide(siteId, r.id, decision);
      notify.success(updated?.status === "submitted" ? `Approval recorded for #${shortId(r.id)}. It needs another approver.` : `Request #${shortId(r.id)} ${decision}`);
      requests.reload();
    } catch (e) {
      notify.error(toRequestError(e).message);
      requests.reload();
    } finally {
      setBusy(null);
    }
  };

  const handleBulkDecision = async (
    selected: RequestRecord[],
    decision: "approved" | "rejected",
    clearSelection: () => void,
  ) => {
    let successCount = 0;
    const decidable = selected.filter((r) => r.requestedBy !== userId && !(decision === "approved" && r.signedOffBy?.includes(userId ?? "")));
    for (const req of decidable) {
      try {
        await opsApi.decide(siteId, req.id, decision);
        successCount++;
      } catch (err) {
        notify.error(`Failed to ${decision} request #${shortId(req.id)}: ${toRequestError(err).message}`);
      }
    }
    notify.success(`Bulk operation complete: ${successCount} of ${decidable.length} requests ${decision === "approved" ? "approved or signed off" : decision}`);
    clearSelection();
    requests.reload();
  };

  const pending = requests.data?.items.filter((r) => r.status === "submitted") ?? [];
  const now = useNow(1000);

  const bulkActions: BulkAction<RequestRecord>[] = canDecide
    ? [
        {
          label: "Approve Selected",
          icon: <CheckCircle2 className="h-4 w-4 mr-1 text-emerald-600" />,
          variant: "green",
          onClick: (selected, clear) => handleBulkDecision(selected, "approved", clear),
        },
        {
          label: "Reject Selected",
          icon: <XCircle className="h-4 w-4 mr-1 text-rose-600" />,
          variant: "danger",
          onClick: (selected, clear) => handleBulkDecision(selected, "rejected", clear),
        },
      ]
    : [];

  return (
    <>
      <PageHeader
        title={page.title}
        subtitle="Requests waiting for a decision. Deadlines and second approvals are set in the site's approval settings."
      />
      {hasRepairs && <RepairApprovals />}
      {requests.loading && !requests.data && <LoadingState />}
      {requests.error ? <ErrorState error={requests.error} onRetry={requests.reload} /> : null}
      {requests.data && (
        <DataTable
          caption="Approval queue"
          rows={pending}
          rowKey={(r) => r.id}
          emptyTitle="The approval queue is empty"
          emptyHint="Newly submitted requests will appear here."
          selectable={canDecide}
          bulkActions={bulkActions}
          columns={[
            { key: "id", header: "Request", render: (r) => <span className="font-medium">#{shortId(r.id)}</span> },
            { key: "qty", header: "Qty", align: "right", render: (r) => totalQuantity(r) },
            { key: "status", header: "Status", render: (r) => <StatusBadge status={r.status} /> },
            {
              key: "approvals",
              header: "Approvals",
              render: (r) => `${r.signedOffBy?.length ?? 0} of ${r.requiredApprovals ?? 1}`,
            },
            { key: "sla", header: "Deadline", render: (r) => <Deadline request={r} now={now} /> },
            { key: "created", header: "Submitted", render: (r) => formatDateTime(r.createdAt) },
            {
              key: "actions",
              header: "Decision",
              render: (r) =>
                canDecide && r.requestedBy === userId ? (
                  <span className="text-xs text-muted">Your own request: another approver must decide</span>
                ) : canDecide ? (
                  <div className="flex gap-2">
                    {r.signedOffBy?.includes(userId ?? "") ? (
                      <span className="text-xs text-muted">You approved; waiting for another approver</span>
                    ) : (
                      <Button variant="primary" loading={busy === r.id} onClick={() => decide(r, "approved")} aria-label={`Approve request ${shortId(r.id)}`}>Approve</Button>
                    )}
                    <Button disabled={busy === r.id} onClick={() => decide(r, "rejected")} aria-label={`Reject request ${shortId(r.id)}`}>Reject</Button>
                  </div>
                ) : (
                  <span className="text-xs text-muted">Read-only for your role</span>
                ),
            },
          ]}
        />
      )}
    </>
  );
}
