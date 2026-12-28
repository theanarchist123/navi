import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { Loader2 } from "lucide-react";

type Variant = "primary" | "secondary" | "danger" | "ghost" | "outline" | "blue" | "green";

const variants: Record<Variant, string> = {
  primary: "border border-[#0F172A] bg-[#FBBC04] text-[#0F172A] shadow-[2px_2px_0px_#0F172A] hover:bg-[#F59E0B]",
  secondary: "border border-line bg-surface text-ink hover:bg-slate-50 dark:hover:bg-slate-800",
  outline: "border border-line bg-transparent text-ink hover:bg-slate-50 dark:hover:bg-slate-800",
  danger: "bg-[#C5221F] text-white hover:bg-[#A50E0E]",
  blue: "bg-[#2563EB] text-white hover:bg-[#1D4ED8]",
  green: "bg-[#15803D] text-white hover:bg-[#166534]",
  ghost: "text-muted hover:bg-black/5 hover:text-ink dark:hover:bg-white/10",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  loading?: boolean;
}

export function Button({ variant = "secondary", loading, disabled, children, className = "", ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={`inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 select-none ${variants[variant]} ${className}`}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

interface FieldProps {
  label: string;
  error?: string | undefined;
  hint?: string;
  rightAction?: ReactNode;
}

const inputClass =
  "h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 disabled:opacity-60 aria-[invalid=true]:border-[#C5221F]";

export const TextField = forwardRef<HTMLInputElement, FieldProps & InputHTMLAttributes<HTMLInputElement>>(function TextField(
  { label, error, hint, rightAction, className = "", ...rest },
  ref,
) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-xs font-bold text-[#0F172A] dark:text-slate-200">
        {label}
      </label>
      <div className="relative">
        <input ref={ref} id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} className={`${inputClass} ${rightAction ? "pr-10" : ""}`} {...rest} />
        {rightAction && (
          <div className="absolute inset-y-0 right-0 flex items-center pr-2.5">
            {rightAction}
          </div>
        )}
      </div>
      {hint && !error && <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">{hint}</p>}
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-1 font-bold text-xs text-[#EA4335]">
          {error}
        </p>
      )}
    </div>
  );
});

export const SelectField = forwardRef<HTMLSelectElement, FieldProps & SelectHTMLAttributes<HTMLSelectElement>>(function SelectField(
  { label, error, children, className = "", ...rest },
  ref,
) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-bold text-[#0F172A] dark:text-slate-200">
        {label}
      </label>
      <select ref={ref} id={id} aria-invalid={error ? true : undefined} className={inputClass} {...rest}>
        {children}
      </select>
      {error && (
        <p role="alert" className="mt-1 font-bold text-xs text-[#EA4335]">
          {error}
        </p>
      )}
    </div>
  );
});

type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "yellow";
const tones: Record<Tone, string> = {
  neutral: "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-100",
  yellow: "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200",
  success: "bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200",
  warning: "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200",
  danger: "bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200",
  info: "bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200",
};

/** Status is always conveyed by text, never colour alone. */
export function Badge({ tone = "neutral", children, className = "" }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

const statusTone: Record<string, Tone> = {
  draft: "neutral",
  submitted: "info",
  approved: "success",
  rejected: "danger",
  assigned: "yellow",
  fulfilled: "success",
  cancelled: "neutral",
};
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone[status] ?? "neutral"} className="capitalize">{status}</Badge>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, children, actions }: { title?: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <section className="devfest-card overflow-hidden">
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
          <h2 className="text-base font-bold text-ink">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-4 text-ink">{children}</div>
    </section>
  );
}

export { ThemeToggle } from "./ThemeToggle";

