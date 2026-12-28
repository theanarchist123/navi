import { Link } from "react-router-dom";
import { ChevronRight, Download } from "lucide-react";
import { ErrorState, LoadingState } from "../../components/feedback";
import { Button, PageHeader, Panel, StatusBadge } from "../../components/ui";
import { Lines } from "../../components/ui/Lines";
import { useAsync } from "../../hooks/useAsync";
import { formatDateTime } from "../../lib/format";
import { opsApi } from "../../services";
import { useSession } from "../../stores/session";
import { notify } from "../../stores/toast";
import { useSiteRuntime } from "../context";
import type { ModuleProps } from "../registry";
import { SetupChecklist } from "./SetupChecklist";

export function DashboardModule({ page }: ModuleProps) {
  const { siteId, config, permissions, basePath } = useSiteRuntime();
  const userId = useSession((s) => s.session?.user.id);
  const canStock = permissions.has("inventory:view");
  const canRequests = permissions.has("request:view");

  const items = useAsync(() => (canStock ? opsApi.items(siteId) : Promise.resolve(null)), [siteId, canStock]);
  const requests = useAsync(() => (canRequests ? opsApi.requests(siteId) : Promise.resolve(null)), [siteId, canRequests]);

  const stock = items.data?.items ?? [];
  const low = stock.filter((i) => i.onHand <= i.reorderLevel);
  const all = requests.data?.items ?? [];
  const waiting = all.filter((r) => r.status === "submitted");
  const ready = all.filter((r) => r.status === "approved");

  // Only screens this person can actually open are offered as destinations.
  const pathOf = (...types: string[]) => {
    const found = config.pages.find((p) => {
      const type = config.modules.nodes.find((n) => n.id === p.nodeId)?.moduleType;
      return type && types.includes(type) && (!p.requiredPermission || permissions.has(p.requiredPermission));
    });
    return found ? `${basePath}/${found.path}` : null;
  };
  const decidable = waiting.filter((r) => r.requestedBy !== userId && !r.signedOffBy?.includes(userId ?? ""));
  const attention = [
    { count: permissions.has("approval:decide") ? decidable.length : 0, one: "request is waiting for your decision", many: "requests are waiting for your decision", to: pathOf("approval") },
    { count: permissions.has("assignment:create") ? ready.length : 0, one: "approved request is ready to issue", many: "approved requests are ready to issue", to: pathOf("material-assignment", "assignment-frontend") },
    { count: low.length, one: "item is at or below its reorder level", many: "items are at or below their reorder level", to: pathOf("inventory") },
  ].filter((a) => a.count > 0);

  const numbers = [
    ...(items.data ? [{ label: "Stock items", value: items.data.total }, { label: "Low stock", value: low.length }] : []),
    ...(requests.data ? [{ label: "Waiting for approval", value: waiting.length }, { label: "Ready to issue", value: ready.length }] : []),
  ];

  const exportExcel = async () => {
    try {
      const url = URL.createObjectURL(await opsApi.downloadExcel(siteId));
      const a = document.createElement("a");
      a.href = url;
      a.download = `inventory-${config.slug || siteId}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      notify.success("Inventory Excel report exported");
    } catch {
      notify.error("Could not export report");
    }
  };

  const requestsPath = pathOf("request");
  const loaded = (!canStock || items.data) && (!canRequests || requests.data);

  return (
    <>
      <PageHeader
        title={page.title}
        actions={
          canStock && (
            <Button variant="secondary" onClick={exportExcel}>
              <Download className="h-4 w-4" aria-hidden /> Stock to Excel
            </Button>
          )
        }
      />

      <SetupChecklist />

      {(items.loading || requests.loading) && <LoadingState />}
      {items.error ? <ErrorState error={items.error} onRetry={items.reload} /> : null}
      {requests.error ? <ErrorState error={requests.error} onRetry={requests.reload} /> : null}

      <div className="flex flex-col gap-4">
        {loaded && (canStock || canRequests) && (
          <Panel title="Needs your attention">
            {attention.length === 0 ? (
              <p className="text-sm text-muted">Nothing is waiting for you.</p>
            ) : (
              <ul className="divide-y divide-line">
                {attention.map((a) => {
                  const body = (
                    <>
                      <span className="w-10 shrink-0 text-xl font-bold tabular-nums">{a.count}</span>
                      <span className="min-w-0 flex-1 text-sm">{a.count === 1 ? a.one : a.many}</span>
                      {a.to && <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />}
                    </>
                  );
                  return (
                    <li key={a.many}>
                      {a.to ? (
                        <Link to={a.to} className="flex items-center gap-3 py-2.5 hover:underline">{body}</Link>
                      ) : (
                        <div className="flex items-center gap-3 py-2.5">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        )}

        {numbers.length > 0 && (
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {numbers.map((n) => (
              <div key={n.label} className="devfest-card p-4">
                <dt className="text-sm text-muted">{n.label}</dt>
                <dd className="mt-1 text-3xl font-bold tabular-nums">{n.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {requests.data && (
          <Panel title="Recent requests" actions={requestsPath && <Link to={requestsPath} className="text-sm font-semibold underline">See all</Link>}>
            {all.length === 0 ? (
              <p className="text-sm text-muted">No requests yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {all.slice(0, 6).map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <Lines lines={r.lines} />
                      <p className="text-xs text-muted">{r.requestedByName ?? "—"} · {formatDateTime(r.createdAt)}</p>
                    </div>
                    <StatusBadge status={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
    </>
  );
}
