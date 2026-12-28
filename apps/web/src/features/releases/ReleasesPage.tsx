import { useState } from "react";
import type { ReleaseDiff, ReleaseSummary } from "@opshub/contracts";
import { ErrorState, LoadingState } from "../../components/feedback";
import { DataTable } from "../../components/tables/DataTable";
import { Badge, Button, PageHeader, Panel } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { toRequestError } from "../../lib/api";
import { formatDateTime, shortId } from "../../lib/format";
import { useSiteRuntime } from "../../runtime/context";
import { releasesApi } from "../../services";
import { notify } from "../../stores/toast";
import { ImpactDialog } from "./ImpactDialog";

/** "request.submitted" becomes "Request submitted". */
const plain = (action: string) => {
  const text = action.replace(/[._-]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function ReleasesPage() {
  const { siteId, reload } = useSiteRuntime();
  const releases = useAsync(() => releasesApi.list(siteId), [siteId]);
  const audit = useAsync(() => releasesApi.audit(siteId), [siteId]);
  const [diff, setDiff] = useState<ReleaseDiff | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [target, setTarget] = useState<ReleaseSummary | null>(null);
  const [summary, setSummary] = useState<{ version: number; sentences: string[] } | null>(null);
  const [tab, setTab] = useState<"versions" | "activity">("versions");
  const active = releases.data?.find((r) => r.isActive);

  const showDiff = async (r: ReleaseSummary) => {
    try {
      setDiff(await releasesApi.diff(siteId, r.id));
    } catch (e) {
      notify.error(toRequestError(e).message);
    }
  };
  const showSummary = async (r: ReleaseSummary) => {
    try {
      setSummary(await releasesApi.summary(siteId, r.id));
    } catch (e) {
      notify.error(toRequestError(e).message);
    }
  };
  const rollback = async (r: ReleaseSummary, confirmDestructive: boolean) => {
    if (!active) return;
    setBusy(r.version);
    try {
      const created = await releasesApi.rollback(siteId, { targetVersion: r.version, baseVersion: active.version, ...(confirmDestructive ? { confirmDestructive: true } : {}) });
      setTarget(null);
      notify.success(`Rolled back to v${r.version} as new release v${created.version}`);
      releases.reload();
      audit.reload();
      reload();
    } catch (e) {
      notify.error(toRequestError(e).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader title="Version history" subtitle="Every published change to this site. Going back to an older version keeps the history." />
      <div role="tablist" aria-label="History" className="mb-4 flex gap-1 border-b border-line">
        {(["versions", "activity"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === id ? "border-[#FBBC04] text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {id === "versions" ? "Versions" : "Activity log"}
          </button>
        ))}
      </div>
      {tab === "versions" && (
        <>
      {releases.loading && !releases.data && <LoadingState />}
      {releases.error ? <ErrorState error={releases.error} onRetry={releases.reload} /> : null}
      {releases.data && (
        <DataTable
          caption="Release history"
          rows={releases.data}
          rowKey={(r) => r.id}
          columns={[
            { key: "v", header: "Version", render: (r) => <span className="font-medium">v{r.version}</span> },
            { key: "s", header: "Status", render: (r) => (r.isActive ? <Badge tone="success">Current</Badge> : <Badge>Old</Badge>) },
            { key: "n", header: "Note", render: (r) => r.note ?? "—" },
            { key: "rb", header: "Restored from", render: (r) => (r.rolledBackToVersion ? `v${r.rolledBackToVersion}` : "—") },
            { key: "at", header: "Published", render: (r) => formatDateTime(r.publishedAt) },
            {
              key: "a",
              header: "",
              render: (r) => (
                <div className="flex gap-2">
                  <Button onClick={() => showSummary(r)} aria-label={`Explain version ${r.version} in plain English`}>What changed</Button>
                  <Button onClick={() => showDiff(r)} aria-label={`Show changes in version ${r.version}`}>Technical diff</Button>
                  <Button disabled={r.isActive} loading={busy === r.version} onClick={() => setTarget(r)} aria-label={`Roll back to version ${r.version}`}>Roll back to this</Button>
                </div>
              ),
            },
          ]}
        />
      )}
      {target && active && (
        <ImpactDialog
          siteId={siteId}
          title={`Roll back to v${target.version}?`}
          confirmLabel="Roll back"
          busy={busy === target.version}
          request={{ baseVersion: active.version, targetVersion: target.version }}
          onConfirm={(confirm) => void rollback(target, confirm)}
          onClose={() => setTarget(null)}
        />
      )}
      {summary && (
        <div className="mt-4">
          <Panel title={`What changed in v${summary.version}`} actions={<Button variant="ghost" onClick={() => setSummary(null)}>Close</Button>}>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {summary.sentences.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </Panel>
        </div>
      )}
      {diff && (
        <div className="mt-4">
          <Panel title={`Changes in v${diff.toVersion}${diff.fromVersion ? ` vs v${diff.fromVersion}` : ""}`} actions={<Button variant="ghost" onClick={() => setDiff(null)}>Close</Button>}>
            {diff.entries.length === 0 ? (
              <p className="text-sm text-muted">No differences.</p>
            ) : (
              <ul className="max-h-72 overflow-auto text-sm">
                {diff.entries.map((e) => (
                  <li key={e.path} className="flex gap-2 py-0.5">
                    <Badge tone={e.change === "added" ? "success" : e.change === "removed" ? "danger" : "warning"}>{e.change}</Badge>
                    <code className="text-xs">{e.path || "(root)"}</code>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
        </>
      )}
      {tab === "activity" && (
        <>
          {audit.loading && <LoadingState />}
          {audit.error ? <ErrorState error={audit.error} onRetry={audit.reload} /> : null}
          {audit.data && (
            <DataTable
              caption="Activity log"
              rows={[...audit.data].reverse()}
              rowKey={(e) => e.id}
              emptyTitle="Nothing recorded yet"
              columns={[
                { key: "at", header: "When", render: (e) => formatDateTime(e.createdAt) },
                { key: "act", header: "What happened", render: (e) => plain(e.action) },
                { key: "ent", header: "Record", render: (e) => (e.entityId ? `${e.entityType} #${shortId(e.entityId)}` : e.entityType) },
                { key: "actor", header: "Who", render: (e) => (e.actorId ? `#${shortId(e.actorId)}` : "System") },
              ]}
            />
          )}
        </>
      )}
    </>
  );
}
