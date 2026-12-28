import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { EmptyState, ErrorState, LoadingState } from "../../components/feedback";
import { PageHeader, Panel } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { useSiteRuntime } from "../../runtime/context";
import type { ModuleProps } from "../../runtime/registry";
import { opsApi } from "../../services";

const STATUSES = ["submitted", "approved", "assigned", "fulfilled", "rejected"];

/** Charts are aggregated client-side from live API rows the user can already see. No invented data. */
export function AnalyticsModule({ page }: ModuleProps) {
  const { siteId, permissions } = useSiteRuntime();
  const canRequests = permissions.has("request:view");
  const canStock = permissions.has("inventory:view");
  const requests = useAsync(() => (canRequests ? opsApi.requests(siteId) : Promise.resolve(null)), [siteId, canRequests]);
  const items = useAsync(() => (canStock ? opsApi.items(siteId) : Promise.resolve(null)), [siteId, canStock]);

  const loading = requests.loading || items.loading;
  const error = requests.error ?? items.error;

  return (
    <>
      <PageHeader title={page.title} subtitle="Current requests and stock." />
      {loading && <LoadingState />}
      {error ? <ErrorState error={error} onRetry={() => (requests.reload(), items.reload())} /> : null}
      {!loading && !error && !requests.data && !items.data && (
        <EmptyState title="No analytics sources available" hint="Your role has no permission to view the records analytics are built from." />
      )}
      <div className={`grid items-start gap-4 ${requests.data && items.data ? "lg:grid-cols-2" : ""}`}>
        {requests.data && (
          <Panel title="Requests by status">
            {requests.data.items.length === 0 ? (
              <EmptyState title="No requests recorded" />
            ) : (
              <Chart data={STATUSES.map((s) => ({ label: s, value: requests.data!.items.filter((r) => r.status === s).length }))} unit="requests" />
            )}
          </Panel>
        )}
        {items.data && (
          <Panel title="Stock on hand by item">
            {items.data.items.length === 0 ? <EmptyState title="No inventory items" /> : <Chart data={items.data.items.map((i) => ({ label: i.name, value: i.onHand }))} unit="on hand" />}
          </Panel>
        )}
      </div>
    </>
  );
}

function Chart({ data, unit }: { data: { label: string; value: number }[]; unit: string }) {
  const tick = { fontSize: 12, fill: "var(--muted)" };
  return (
    <div role="img" aria-label={data.map((d) => `${d.label}: ${d.value}`).join(", ")} style={{ height: Math.max(200, data.length * 34 + 40) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 0, right: 16, top: 4, bottom: 4 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" allowDecimals={false} stroke="var(--border)" tick={tick} />
          <YAxis type="category" dataKey="label" width={150} stroke="var(--border)" tick={tick} />
          <Tooltip
            cursor={{ fill: "var(--border)", opacity: 0.3 }}
            content={({ active, payload }) => {
              const item = active && payload && payload.length > 0 ? payload[0] : null;
              if (!item) return null;
              return (
                <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink shadow-lg">
                  <p className="text-muted">{String(item.payload?.label ?? "")}</p>
                  <p className="text-base font-bold">
                    {item.value} <span className="text-xs font-normal">{unit}</span>
                  </p>
                </div>
              );
            }}
          />
          <Bar dataKey="value" fill="#FBBC04" radius={[0, 4, 4, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
