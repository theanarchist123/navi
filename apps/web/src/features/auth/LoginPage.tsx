import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { loginRequestSchema, type LoginRequest } from "@opshub/contracts";
import { Button, TextField } from "../../components/ui";
import { toRequestError } from "../../lib/api";
import { useSession } from "../../stores/session";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

const demoPersonas = [
  {
    id: "platform-admin",
    label: "Platform Admin",
    email: "admin@opshub.local",
    scope: ["All sites", "New sites", "Security checks", "Visual Builder"],
  },
  {
    id: "storekeeper",
    label: "Storekeeper",
    email: "storekeeper@opshub.local",
    scope: ["Central Stores", "Stock Intake", "Optical Scanning", "Ledgers"],
  },
  {
    id: "technician",
    label: "Technician",
    email: "technician@opshub.local",
    scope: ["Service Centre", "PCB Repairs", "Return Restocking"],
  },
  {
    id: "approver",
    label: "Approver",
    email: "approver@opshub.local",
    scope: ["Workflow Approvals", "SLA Breaches", "Dispatch Releases"],
  },
  {
    id: "dispatcher",
    label: "Dispatcher",
    email: "dispatcher@opshub.local",
    scope: ["Distribution Unit", "Material Assignments", "Consumption"],
  },
] as const;

// Demo sign-in shortcuts exist in development builds only, so a deployed site publishes no password.
const DEMO_PASSWORD = import.meta.env.DEV ? "opshub-dev-1" : "";

/** Only same-app paths are honoured, so a crafted link cannot redirect a user off-site after login. */
function safeReturnPath(v: unknown): string {
  return typeof v === "string" && /^\/(?!\/)/.test(v) && !v.startsWith("/login") ? v : "/sites";
}

export function LoginPage() {
  const { status, login } = useSession();
  const navigate = useNavigate();
  const from = safeReturnPath((useLocation().state as { from?: unknown } | null)?.from);
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [selectedPersona, setSelectedPersona] = useState<string | null>(null);
  const { register, handleSubmit, formState, setValue } = useForm<LoginRequest>({ resolver: zodResolver(loginRequestSchema) });

  if (status === "authenticated") return <Navigate to={from} replace />;

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await login(values);
      navigate(from, { replace: true });
    } catch (e) {
      setServerError(toRequestError(e).message);
    }
  });

  const selectPersona = (persona: typeof demoPersonas[number]) => {
    setSelectedPersona(persona.id);
    setValue("email", persona.email, { shouldDirty: true, shouldValidate: true });
    setValue("password", DEMO_PASSWORD, { shouldDirty: true, shouldValidate: true });
  };
  const activePersona = demoPersonas.find((persona) => persona.id === selectedPersona);

  return (
    <main className="flex min-h-full items-center justify-center overflow-auto bg-bg p-4">
      <div className="w-full max-w-md py-6">
        <div className="mb-5 flex flex-col items-center text-center">
          <img src="/navi-logo.png" alt="" className="h-12 w-12 rounded-lg object-contain" />
          <h1 id="login-title" className="mt-3 text-2xl font-bold tracking-tight text-ink">Sign in to NAVI</h1>
          <p className="mt-1 text-sm text-muted">Stock, requests and repairs for all your sites.</p>
        </div>

        <div className="devfest-card p-5 sm:p-6">
          <form onSubmit={onSubmit} noValidate aria-labelledby="login-title" className="space-y-3">
            {serverError && (
              <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
                {serverError}
              </div>
            )}
            <TextField label="Email" type="email" autoComplete="username" error={formState.errors.email?.message} {...register("email")} />
            <TextField
              label="Password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              error={formState.errors.password?.message}
              rightAction={
                <button type="button" tabIndex={-1} onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"} className="p-1 text-muted hover:text-ink">
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              }
              {...register("password")}
            />
            <Button type="submit" variant="primary" loading={formState.isSubmitting} className="mt-2 w-full">
              Sign in
            </Button>
          </form>
        </div>

        <p className="mt-4 text-center text-sm text-muted">No account or forgot your password? Ask your administrator.</p>

        {import.meta.env.DEV && (
          <section aria-labelledby="access-profile-title" className="mt-4 rounded-xl border border-dashed border-line p-3">
            <h2 id="access-profile-title" className="mb-2 text-xs font-semibold text-muted">Demo accounts (development only)</h2>
            <div role="group" aria-label="Choose a demo access role" className="grid grid-cols-3 gap-1.5">
              {demoPersonas.map((persona) => {
                const selected = selectedPersona === persona.id;
                return (
                  <button
                    key={persona.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => selectPersona(persona)}
                    className={`min-h-9 rounded-lg border px-1.5 text-xs font-semibold ${selected ? "border-[#2563EB] text-[#1D4ED8] dark:text-[#93C5FD]" : "border-line text-muted hover:text-ink"}`}
                  >
                    {persona.label}
                  </button>
                );
              })}
            </div>
            <div aria-live="polite" className="text-xs text-muted">
              {activePersona && (
                <p className="mt-2">
                  {activePersona.scope.join(" · ")}. Demo credentials filled below.
                </p>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
