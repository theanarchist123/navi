import { ExternalLink, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { DeployedWebsite, WebsiteTemplate } from "@opshub/contracts";
import { AccessDialog } from "./AccessControl";
import { TemplateCard } from "./TemplateCard";

export function TemplateGallery({ templates, query, selectedId, onSelect }: { templates: readonly WebsiteTemplate[]; query: string; selectedId: string | null; onSelect: (t: WebsiteTemplate) => void }) {
  const q = query.trim().toLowerCase();
  const shown = templates.filter((t) => !q || [t.name, t.tagline, t.description, t.theme.shell, ...t.modules].some((s) => s.toLowerCase().includes(q)));
  if (shown.length === 0) return <p className="px-1 py-6 text-center text-xs text-[#A5A8A6]">No templates match “{query}”.</p>;
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {shown.map((t) => (
        <TemplateCard key={t.id} template={t} selected={t.id === selectedId} onSelect={() => onSelect(t)} />
      ))}
    </div>
  );
}

/** Websites this admin has deployed, with quick links and access management. */
export function DeployedWebsites({ websites, onChanged }: { websites: readonly DeployedWebsite[]; onChanged: () => void }) {
  const [managing, setManaging] = useState<DeployedWebsite | null>(null);
  if (websites.length === 0) return null;
  return (
    <section className="mt-5 border-t border-line pt-4 dark:border-t-[#334155]" aria-label="Live websites">
      <h3 className="mb-2 px-0.5 text-xs font-bold text-[#0F172A] dark:text-white">Live websites · {websites.length}</h3>
      <ul className="flex flex-col gap-2">
        {websites.map((w) => (
          <li key={w.id} className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 dark:bg-[#1E293B] ">
            <span aria-hidden className="h-6 w-2 shrink-0 rounded-full border border-line dark:border-white" style={{ background: w.primary }} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-bold text-[#0F172A] dark:text-white">{w.name}</span>
              <span className="block truncate text-xs text-slate-500 dark:text-slate-400 font-medium">{w.path} · {w.themeName}</span>
            </span>
            <button type="button" onClick={() => setManaging(w)} title="Manage access" aria-label={`Manage access to ${w.name}`} className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-slate-50 px-2 text-xs font-bold text-[#0F172A] hover:bg-[#FBBC04] dark:bg-[#0B1120] dark:text-white">
              <Users className="h-3.5 w-3.5" aria-hidden /> {w.memberCount}
            </button>
            <Link to={w.path} title="Open website" aria-label={`Open ${w.name}`} className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-[#FBBC04] text-[#0F172A] ">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {managing && (
        <AccessDialog
          website={managing}
          onClose={() => setManaging(null)}
          onSaved={() => {
            setManaging(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}
