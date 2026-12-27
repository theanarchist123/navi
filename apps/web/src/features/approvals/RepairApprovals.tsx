import { useState } from "react";
import { Button, Panel } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { toRequestError } from "../../lib/api";
import { useSiteRuntime } from "../../runtime/context";
import { opsApi } from "../../services";
import { useSession } from "../../stores/session";
import { notify } from "../../stores/toast";

/** Repair jobs waiting for a go-ahead, shown to approvers next to the request queue. */
export function RepairApprovals() {
  const { siteId, permissions } = useSiteRuntime();
  const userId = useSession((s) => s.session?.user.id);
  const repairs = useAsync(() => opsApi.repairs(siteId), [siteId]);
  const [busy, setBusy] = useState<string | null>(null);
  const waiting = (repairs.data?.items ?? []).filter((r) => r.needsApproval && !r.approvedAt && (r.status === "received" || r.status === "diagnosing"));
  if (waiting.length === 0) return null;

  const approve = async (id: string) => {
    setBusy(id);
    try {
      await opsApi.approveRepair(siteId, id);
      notify.success("Job approved");
      repairs.reload();
    } catch (e) {
      notify.error(toRequestError(e).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mb-4">
      <Panel title="Repair jobs waiting for approval">
        <ul className="flex flex-col gap-2 text-sm">
          {waiting.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-mono font-bold">{r.boardSerial}</span>
                {r.customerName ? ` · ${r.customerName}` : ""}
                {r.fault ? ` · ${r.fault}` : ""}
              </span>
              {r.createdBy === userId ? (
                <span className="text-xs text-muted">You logged this job: another approver must decide</span>
              ) : (
                permissions.has("approval:decide") && (
                  <Button variant="primary" loading={busy === r.id} onClick={() => approve(r.id)} aria-label={`Approve job ${r.boardSerial}`}>Approve job</Button>
                )
              )}
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
