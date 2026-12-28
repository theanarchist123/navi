import { useRef, useState } from "react";
import type { RequestRecord } from "@opshub/contracts";
import { ErrorState, LoadingState } from "../../components/feedback";
import { DataTable } from "../../components/tables/DataTable";
import { Button, PageHeader } from "../../components/ui";
import { Lines } from "../../components/ui/Lines";
import { useAsync } from "../../hooks/useAsync";
import { toRequestError } from "../../lib/api";
import { formatDateTime, shortId } from "../../lib/format";
import { useSiteRuntime } from "../../runtime/context";
import type { ModuleProps } from "../../runtime/registry";
import { opsApi } from "../../services";
import { notify } from "../../stores/toast";

export function AssignmentsModule({ page }: ModuleProps) {
  const { siteId, permissions } = useSiteRuntime();
  const requests = useAsync(() => opsApi.requests(siteId), [siteId]);
  const assignments = useAsync(() => opsApi.assignments(siteId), [siteId]);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<"ready" | "issued">("ready");
  // One key per request, reused across retries of the same click, so a retry can never allocate twice.
  const keys = useRef(new Map<string, string>());
  const canAssign = permissions.has("assignment:create");

  const assign = async (r: RequestRecord) => {
    setBusy(r.id);
    const key = keys.current.get(r.id) ?? crypto.randomUUID();
    keys.current.set(r.id, key);
    try {
      await opsApi.assign(siteId, r.id, key);
      keys.current.delete(r.id);
      notify.success(`Stock assigned for request #${shortId(r.id)}`);
    } catch (e) {
      const err = toRequestError(e);
      if (err.status !== 0) keys.current.delete(r.id); // definitive server answer: a new attempt gets a new key
      notify.error(err.message);
    } finally {
      setBusy(null);
      requests.reload();
      assignments.reload();
    }
  };

  const approved = requests.data?.items.filter((r) => r.status === "approved") ?? [];

  const tabs = [
    { id: "ready" as const, label: "Ready to issue", count: approved.length },
    { id: "issued" as const, label: "Issued", count: assignments.data?.length ?? 0 },
  ];

  return (
    <>
      <PageHeader title={page.title} subtitle="Hand out stock for approved requests." />
      <div role="tablist" aria-label="Assignments" className="mb-4 flex gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.id ? "border-[#FBBC04] text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {t.label} <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs dark:bg-slate-700">{t.count}</span>
          </button>
        ))}
      </div>
      {tab === "ready" ? (
        <>
          {requests.loading && !requests.data && <LoadingState />}
          {requests.error ? <ErrorState error={requests.error} onRetry={requests.reload} /> : null}
          {requests.data && (
            <DataTable
              caption="Approved requests"
              rows={approved}
              rowKey={(r) => r.id}
              emptyTitle="Nothing to issue"
              emptyHint="Approved requests appear here."
              columns={[
                { key: "id", header: "Request", render: (r) => <span className="font-medium">#{shortId(r.id)}</span> },
                { key: "items", header: "Items", render: (r) => <Lines lines={r.lines} /> },
                { key: "by", header: "Asked by", render: (r) => r.requestedByName ?? "—" },
                {
                  key: "a",
                  header: "",
                  align: "right",
                  render: (r) =>
                    canAssign ? (
                      <Button variant="primary" loading={busy === r.id} onClick={() => assign(r)} aria-label={`Assign stock for request ${shortId(r.id)}`}>Issue stock</Button>
                    ) : (
                      <span className="text-xs text-muted">Read-only</span>
                    ),
                },
              ]}
            />
          )}
        </>
      ) : (
        <>
          {assignments.loading && !assignments.data && <LoadingState />}
          {assignments.error ? <ErrorState error={assignments.error} onRetry={assignments.reload} /> : null}
          {assignments.data && (
            <DataTable
              caption="Assignments"
              rows={assignments.data}
              rowKey={(a) => a.id}
              emptyTitle="Nothing issued yet"
              columns={[
                { key: "id", header: "Assignment", render: (a) => <span className="font-medium">#{shortId(a.id)}</span> },
                { key: "items", header: "Items", render: (a) => <Lines lines={a.lines} /> },
                { key: "req", header: "Request", render: (a) => `#${shortId(a.requestId)}` },
                { key: "at", header: "Issued", render: (a) => formatDateTime(a.createdAt) },
              ]}
            />
          )}
        </>
      )}
    </>
  );
}
