import { ChevronRight, DatabaseBackup, Plus, Search } from "lucide-react";
import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState, OfflineBanner } from "../../components/feedback";
import { AccountMenu } from "../../components/AccountMenu";
import { Badge, Button, PageHeader, Panel } from "../../components/ui";
import { CommandPalette } from "../../components/palette/CommandPalette";
import { BarcodeScannerModal } from "../../components/barcode/BarcodeScannerModal";
import { saveBlob, toRequestError } from "../../lib/api";
import { useAsync } from "../../hooks/useAsync";
import { hubApi, opsApi, sitesApi } from "../../services";
import { getLastSite } from "../../stores/lastSite";
import { useSession } from "../../stores/session";
import { notify } from "../../stores/toast";

function BackupPanel() {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { blob, fileName } = await hubApi.backup();
      saveBlob(blob, fileName);
      notify.success(`Backup downloaded: ${fileName} (${(blob.size / 1024).toFixed(0)} KB)`);
    } catch (e) {
      notify.error(toRequestError(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-8">
      <Panel title="Hub administration">
        <p className="mb-3 text-sm text-muted">Download a copy of the whole database for safe keeping. Each download is recorded.</p>
        <Button onClick={download} loading={busy}>
          {!busy && <DatabaseBackup className="h-4 w-4 mr-1.5" aria-hidden />} Download Production Backup
        </Button>
      </Panel>
    </div>
  );
}

export function HubPage() {
  const { session } = useSession();
  const sites = useAsync(() => sitesApi.list(), []);
  const overview = useAsync(() => opsApi.hubOverview(), []);
  const lastSlug = getLastSite();

  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const isAdmin = session?.user.isPlatformAdmin;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const stats = new Map(overview.data?.sites.map((s) => [s.slug, s]));
  const problems = (slug: string) => {
    const s = stats.get(slug);
    if (!s) return [];
    return [
      { n: s.overdueApprovals ?? 0, text: "overdue", tone: "danger" as const },
      { n: s.pendingApprovals, text: "awaiting approval", tone: "warning" as const },
      { n: s.lowStock ?? 0, text: "low stock", tone: "warning" as const },
      { n: s.openRepairs ?? 0, text: "in repair", tone: "info" as const },
    ].filter((p) => p.n > 0);
  };

  return (
    <div className="flex min-h-full flex-col bg-bg text-ink">
      <OfflineBanner />
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-4">
        <img src="/navi-logo.png" alt="" className="h-8 w-8 rounded-md object-contain" />
        <span className="text-lg font-bold">NAVI</span>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={() => setIsPaletteOpen(true)} aria-label="Search" title="Search (Ctrl K)" className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-2.5 text-sm text-muted hover:text-ink">
            <Search className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Search</span>
          </button>
          <AccountMenu />
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl p-4 pb-12 sm:p-6">
        <PageHeader
          title="Your sites"
          actions={
            isAdmin && (
              <Link to="/sites/new" className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#0F172A] bg-[#FBBC04] px-4 text-sm font-semibold text-[#0F172A] shadow-[2px_2px_0px_#0F172A] hover:bg-[#F59E0B]">
                <Plus className="h-4 w-4" aria-hidden /> New site
              </Link>
            )
          }
        />

        {sites.loading && !sites.data && <LoadingState label="Loading your sites…" />}
        {sites.error ? <ErrorState error={sites.error} onRetry={sites.reload} /> : null}
        {overview.error ? <ErrorState error={overview.error} onRetry={overview.reload} /> : null}
        {sites.data && sites.data.length === 0 && (
          <EmptyState
            title={isAdmin ? "No sites yet" : "No sites assigned"}
            hint={isAdmin ? "Use “New site” above to create your first site." : "Ask a platform administrator to add you to a site."}
          />
        )}
        {sites.data && sites.data.length > 0 && (
          <ul className="devfest-card divide-y divide-line overflow-hidden" aria-label="Sites">
            {sites.data.map((s) => (
              <li key={s.id}>
                <Link to={`/s/${s.slug}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-bold">{s.name}</p>
                    <p className="text-xs text-muted">
                      {stats.has(s.slug) ? `${stats.get(s.slug)!.inventoryItems} stock items · ${stats.get(s.slug)!.pendingRequests} open requests` : s.slug}
                      {s.slug === lastSlug ? " · last opened" : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {problems(s.slug).map((p) => (
                      <Badge key={p.text} tone={p.tone}>{p.n} {p.text}</Badge>
                    ))}
                    {stats.has(s.slug) && problems(s.slug).length === 0 && <Badge tone="success">All clear</Badge>}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}

        {isAdmin && <BackupPanel />}
      </main>

      <CommandPalette isOpen={isPaletteOpen} onClose={() => setIsPaletteOpen(false)} onOpenScanner={() => setIsScannerOpen(true)} />
      <BarcodeScannerModal isOpen={isScannerOpen} onClose={() => setIsScannerOpen(false)} />
    </div>
  );
}
