import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Circle } from "lucide-react";
import { Button, Panel } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { opsApi, usersApi } from "../../services";
import { useSession } from "../../stores/session";
import { useSiteRuntime } from "../context";

const storageKey = (siteId: string) => `navi.setup-hidden.${siteId}`;

/** First-run steps for a site. Each ticks itself from real data; the list goes away once all are done. */
export function SetupChecklist() {
  const { siteId, config, basePath } = useSiteRuntime();
  const admin = useSession((s) => s.session?.user.isPlatformAdmin === true);
  const [hidden, setHidden] = useState(() => localStorage.getItem(storageKey(siteId)) === "1");
  const nodeOf = (type: string) => config.modules.nodes.find((n) => n.moduleType === type);
  const pageOf = (type: string) => config.pages.find((p) => p.nodeId === nodeOf(type)?.id);

  const state = useAsync(async () => {
    if (!admin || hidden) return null;
    const [users, items, requests] = await Promise.all([
      usersApi.list(),
      pageOf("inventory") ? opsApi.items(siteId) : null,
      pageOf("request") ? opsApi.requests(siteId) : null,
    ]);
    return {
      team: users.users.some((u) => u.isActive && !u.isPlatformAdmin && u.memberships.some((m) => m.siteId === siteId)),
      stock: (items?.total ?? 0) > 0,
      request: (requests?.total ?? 0) > 0,
    };
  }, [siteId, admin, hidden, config]);

  if (!state.data) return null;
  const inventory = pageOf("inventory");
  const request = pageOf("request");
  const approval = nodeOf("approval");
  const steps = [
    ...(inventory ? [{ done: state.data.stock, label: "Add your stock", hint: "Create items or import them from Excel.", to: `${basePath}/${inventory.path}` }] : []),
    { done: state.data.team, label: "Add your team", hint: "Create users and give each a role here. Two-step approval needs two approvers.", to: "/users" },
    ...(approval
      ? [{ done: typeof approval.config.slaHours === "number", label: "Set approval rules", hint: "Select the Approval module, set the deadline and thresholds, then publish.", to: `${basePath}/admin/builder` }]
      : []),
    ...(request ? [{ done: state.data.request, label: "Try a first request", hint: "Submit one and take it through to the end.", to: `${basePath}/${request.path}` }] : []),
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;

  return (
    <div className="mb-6">
      <Panel title={`Set up ${config.name}: ${done} of ${steps.length} done`}>
        <ul className="flex flex-col gap-2 text-sm">
          {steps.map((s) => (
            <li key={s.label} className="flex items-start gap-2">
              {s.done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="Done" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-label="Not done" />}
              <span>
                <Link to={s.to} className="font-bold underline">{s.label}</Link>
                <span className="block text-muted">{s.hint}</span>
              </span>
            </li>
          ))}
        </ul>
        <Button
          variant="secondary"
          className="mt-3"
          onClick={() => {
            localStorage.setItem(storageKey(siteId), "1");
            setHidden(true);
          }}
        >
          Hide this list
        </Button>
      </Panel>
    </div>
  );
}
