import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LogOut, Moon, ShieldCheck, Sun, User, Users } from "lucide-react";
import { useSession } from "../stores/session";
import { useThemeStore } from "../stores/theme";

/** Who is signed in, their role, and the few things that belong to them rather than to a page. */
export function AccountMenu({ role }: { role?: string }) {
  const { session, logout } = useSession();
  const { resolvedTheme, toggleTheme } = useThemeStore();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const dark = resolvedTheme === "dark";

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const name = session?.user.displayName ?? "Account";
  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-slate-100 dark:hover:bg-slate-800";
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label={`Account menu for ${name}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#0F172A] text-sm font-semibold text-white dark:bg-slate-700"
      >
        {name.charAt(0).toUpperCase()}
      </button>
      {open && (
        <div className="devfest-card absolute right-0 top-11 z-50 w-60 p-2 shadow-lg">
          <div className="border-b border-line px-3 pb-2 pt-1">
            <p className="truncate text-sm font-semibold text-ink">{name}</p>
            <p className="truncate text-xs text-muted">{role ? `Role: ${role}` : session?.user.email}</p>
          </div>
          <div className="pt-1">
            <Link to="/account" className={item} onClick={() => setOpen(false)}><User className="h-4 w-4" aria-hidden /> My account</Link>
            {session?.user.isPlatformAdmin && (
              <>
                <Link to="/users" className={item} onClick={() => setOpen(false)}><Users className="h-4 w-4" aria-hidden /> Users</Link>
                <Link to="/trust" className={item} onClick={() => setOpen(false)}><ShieldCheck className="h-4 w-4" aria-hidden /> Security checks</Link>
              </>
            )}
            <button type="button" className={item} onClick={toggleTheme}>
              {dark ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />} {dark ? "Light mode" : "Dark mode"}
            </button>
            <button
              type="button"
              className={item}
              onClick={async () => {
                await logout();
                navigate("/login");
              }}
            >
              <LogOut className="h-4 w-4" aria-hidden /> Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
