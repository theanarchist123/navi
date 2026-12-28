import {
  Boxes,
  ClipboardCheck,
  ClipboardList,
  Command,
  FileSpreadsheet,
  GitBranch,
  History,
  LayoutDashboard,
  PackageCheck,
  Radio,
  RotateCcw,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  ScanLine,
  Search,
  Users,
  Wrench,
  BarChart3,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useState, useEffect, type CSSProperties, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import type { ModuleType } from "@opshub/contracts";
import { OfflineBanner } from "../components/feedback";
import { AccountMenu } from "../components/AccountMenu";
import { useAsync } from "../hooks/useAsync";
import { sitesApi } from "../services";
import { CommandPalette } from "../components/palette/CommandPalette";
import { BarcodeScannerModal } from "../components/barcode/BarcodeScannerModal";
import { useSession } from "../stores/session";
import { useSiteRuntime } from "./context";

export const moduleIcons: Partial<Record<ModuleType, LucideIcon>> = {
  "dashboard-shell": LayoutDashboard,
  inventory: Boxes,
  request: ClipboardList,
  approval: ClipboardCheck,
  "material-assignment": PackageCheck,
  "assignment-frontend": PackageCheck,
  "consumption-tracking": PackageCheck,
  "return-management": RotateCcw,
  "pcb-repair": Wrench,
  "analytics-dashboard": BarChart3,
  "reports-excel": FileSpreadsheet,
  "user-management": Users,
};

interface NavEntry {
  to: string;
  label: string;
  icon: LucideIcon;
}

function useNav(): { main: NavEntry[]; platform: NavEntry[] } {
  const { config, permissions, basePath } = useSiteRuntime();
  const typeOf = (nodeId: string) => config.modules.nodes.find((m) => m.id === nodeId)?.moduleType;
  const hasAssignments = config.pages.some((p) => typeOf(p.nodeId) === "material-assignment" && (!p.requiredPermission || permissions.has(p.requiredPermission)));
  const main = config.navigation.flatMap((n) => {
    const page = config.pages.find((p) => p.id === n.pageId);
    if (!page) return [];
    // Both modules open the same screen, so it is listed once.
    if (hasAssignments && typeOf(page.nodeId) === "assignment-frontend") return [];
    // Role-aware navigation: hide entries the user's permissions cannot open.
    if (page.requiredPermission && !permissions.has(page.requiredPermission)) return [];
    const node = config.modules.nodes.find((m) => m.id === page.nodeId);
    return [{ to: `${basePath}/${page.path}`, label: n.label, icon: (node && moduleIcons[node.moduleType]) || LayoutDashboard }];
  });
  const platform: NavEntry[] = [];
  if (permissions.has("config:manage")) {
    platform.push({ to: `/opshub/bolo-build`, label: "Describe a change", icon: Sparkles });
    platform.push({ to: `${basePath}/admin/builder`, label: "Configuration builder", icon: GitBranch });
    platform.push({ to: `${basePath}/admin/releases`, label: "Version history", icon: History });
  }
  return { main, platform };
}

function NavItem({ entry, onNavigate, iconOnly }: { entry: NavEntry; onNavigate: () => void; iconOnly: boolean }) {
  const Icon = entry.icon;
  return (
    <NavLink
      to={entry.to}
      end
      onClick={onNavigate}
      title={iconOnly ? entry.label : undefined}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${iconOnly ? "justify-center" : ""} ${
          isActive ? "bg-[#FBBC04] font-semibold text-[#0F172A]" : "text-slate-600 hover:bg-slate-100 hover:text-ink dark:text-slate-300 dark:hover:bg-slate-800"
        }`
      }
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      {iconOnly ? <span className="sr-only">{entry.label}</span> : entry.label}
    </NavLink>
  );
}

function SiteSwitcher() {
  const session = useSession((s) => s.session);
  const { slug, config } = useSiteRuntime();
  const navigate = useNavigate();
  // The session knows slugs only; names come from the site list, with the slug as the fallback.
  const sites = useAsync(async () => sitesApi.list(), []);
  const nameOf = (s: string) => (s === slug ? config.name : (sites.data?.find((x) => x.slug === s)?.name ?? s));
  return (
    <div>
      <label htmlFor="site-switcher" className="sr-only">
        Switch site
      </label>
      <select
        id="site-switcher"
        value={slug}
        onChange={(e) => navigate(`/s/${e.target.value}`)}
        className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink"
      >
        {session?.memberships.map((m) => (
          <option key={m.siteId} value={m.siteSlug}>
            {nameOf(m.siteSlug)}
          </option>
        ))}
      </select>
    </div>
  );
}

function PreviewBanner() {
  const { preview } = useSiteRuntime();
  if (!preview) return null;
  return (
    <div role="status" className="bg-amber-100 px-4 py-1.5 text-xs text-amber-900 border-b border-amber-300 font-bold">
      Preview of an unpublished draft configuration. Data shown is live; nothing here has been published.
    </div>
  );
}

/** Application shell: one sidebar layout for every site, tinted with the site's own colours. */
export function SiteShell({ title, children }: { title: string; children: ReactNode }) {
  const { config, slug } = useSiteRuntime();
  const session = useSession((s) => s.session);
  const roleName = session?.memberships.find((m) => m.siteSlug === slug)?.roles.join(", ") || "Member";
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const { main, platform } = useNav();
  const closeMenu = () => setMenuOpen(false);
  // Minimising is a laptop choice; the phone drawer always shows names.
  const iconOnly = collapsed && !menuOpen;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsPaletteOpen((v) => !v);
      }
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const style = { "--accent": config.theme.primary, "--accent-2": config.theme.secondary } as CSSProperties;
  const bottomItem = "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium";

  return (
    <div style={style} className="flex h-full flex-col bg-bg" data-shell="app">
      <OfflineBanner />
      <PreviewBanner />
      <div className="flex min-h-0 flex-1">
        {menuOpen && <button type="button" aria-label="Close menu" className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={closeMenu} />}
        <aside
          className={`fixed inset-y-0 left-0 z-50 flex ${iconOnly ? "w-16 px-2" : "w-64"} shrink-0 flex-col gap-4 border-r border-line bg-surface p-4 md:visible md:static md:z-auto md:translate-x-0 ${
            menuOpen ? "translate-x-0" : "invisible -translate-x-full"
          }`}
        >
          <div className={`flex items-center justify-between gap-2 ${iconOnly ? "flex-col" : ""}`}>
            <Link to="/" className="flex items-center gap-2.5 text-lg font-bold text-ink" title="All sites">
              <img src="/navi-logo.png" alt="NAVI home" className="h-8 w-8 rounded-md object-contain" />
              {!iconOnly && "NAVI"}
            </Link>
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-pressed={collapsed}
              aria-label="Collapse navigation"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-slate-100 hover:text-ink md:inline-flex dark:hover:bg-slate-800"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" aria-hidden /> : <PanelLeftClose className="h-4 w-4" aria-hidden />}
            </button>
          </div>
          {!iconOnly && <SiteSwitcher />}
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
            <nav aria-label="Main" className="flex flex-col gap-1">
              {main.map((e) => (
                <NavItem key={e.to} entry={e} onNavigate={closeMenu} iconOnly={iconOnly} />
              ))}
            </nav>
            {platform.length > 0 && (
              <nav aria-label="Platform administration" className="flex flex-col gap-1 border-t border-line pt-4">
                {!iconOnly && <p className="px-3 pb-1 text-xs font-semibold text-muted">Site setup</p>}
                {platform.map((e) => (
                  <NavItem key={e.to} entry={e} onNavigate={closeMenu} iconOnly={iconOnly} />
                ))}
              </nav>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-4">
            <button type="button" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink hover:bg-slate-100 md:hidden dark:hover:bg-slate-800">
              <Menu className="h-5 w-5" aria-hidden />
            </button>
            <p className="min-w-0 truncate text-sm text-muted">
              {config.name}
              <span className="hidden sm:inline"> / {title}</span>
            </p>
            <div className="ml-auto flex items-center gap-2">
              <button type="button" onClick={() => setIsPaletteOpen(true)} aria-label="Search" title="Search (Ctrl K)" className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-2.5 text-sm text-muted hover:text-ink">
                <Search className="h-4 w-4" aria-hidden />
                <span className="hidden lg:inline">Search</span>
              </button>
              <button type="button" onClick={() => setIsScannerOpen(true)} aria-label="Scan a code" title="Scan a code" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line text-muted hover:text-ink">
                <ScanLine className="h-4 w-4" aria-hidden />
              </button>
              <AccountMenu role={roleName} />
            </div>
          </header>
          <main className="min-h-0 flex-1 overflow-auto p-4 pb-20 text-ink md:p-6" aria-label={title}>
            {children}
          </main>
        </div>
      </div>

      <nav aria-label="Quick links" className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-stretch border-t border-line bg-surface md:hidden">
        {main.slice(0, 4).map((entry) => {
          const Icon = entry.icon;
          return (
            <NavLink key={entry.to} to={entry.to} end className={({ isActive }) => `${bottomItem} ${isActive ? "text-ink" : "text-muted"}`}>
              <Icon className="h-5 w-5" aria-hidden />
              <span className="max-w-full truncate px-1">{entry.label}</span>
            </NavLink>
          );
        })}
        <button type="button" onClick={() => setMenuOpen(true)} className={`${bottomItem} text-muted`}>
          <Menu className="h-5 w-5" aria-hidden />
          Menu
        </button>
      </nav>

      <CommandPalette isOpen={isPaletteOpen} onClose={() => setIsPaletteOpen(false)} onOpenScanner={() => setIsScannerOpen(true)} />
      <BarcodeScannerModal isOpen={isScannerOpen} onClose={() => setIsScannerOpen(false)} />
    </div>
  );
}
