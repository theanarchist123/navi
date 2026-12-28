import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { changePasswordPayloadSchema } from "@opshub/contracts";
import { EmptyState } from "../../components/feedback";
import { Button, PageHeader, Panel, TextField } from "../../components/ui";
import { toRequestError } from "../../lib/api";
import type { ModuleProps } from "../../runtime/registry";
import { authApi } from "../../services";
import { useSession } from "../../stores/session";
import { notify } from "../../stores/toast";
import { UsersPanel } from "./UsersPanel";

const Page = ({ children }: { children: ReactNode }) => (
  <main className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
    <Link to="/sites" className="text-sm font-semibold text-ink underline">Back to all sites</Link>
    {children}
  </main>
);

const useIsPlatformAdmin = () => useSession((s) => s.session?.user.isPlatformAdmin === true);
const adminsOnly = <EmptyState title="Administrators only" hint="Ask a platform administrator to add or change users." />;

export function UsersPage() {
  const admin = useIsPlatformAdmin();
  return (
    <Page>
      <PageHeader title="Users" subtitle="Who can sign in, and what they can do at each site." />
      {admin ? <UsersPanel /> : adminsOnly}
    </Page>
  );
}

/** The "user-management" module inside a site. */
export function UsersModule({ page }: ModuleProps) {
  const admin = useIsPlatformAdmin();
  return (
    <>
      <PageHeader title={page.title} subtitle="Who can sign in, and what they can do at each site." />
      {admin ? <UsersPanel /> : adminsOnly}
    </>
  );
}

export function AccountPage() {
  const email = useSession((s) => s.session?.user.email);
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = changePasswordPayloadSchema.safeParse({ currentPassword, newPassword });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the form");
    if (newPassword !== confirm) return setError("The two new passwords do not match");
    setSaving(true);
    try {
      await authApi.changePassword(parsed.data);
      setCurrent("");
      setNext("");
      setConfirm("");
      notify.success("Password changed. Other devices have been signed out.");
    } catch (err) {
      setError(toRequestError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Page>
      <PageHeader title="My account" subtitle={email ?? ""} />
      <Panel title="Change password">
        <form onSubmit={submit} noValidate className="flex max-w-sm flex-col gap-3">
          <TextField label="Current password" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} />
          <TextField label="New password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNext(e.target.value)} />
          <TextField label="Repeat new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <Button type="submit" variant="primary" loading={saving}>Change password</Button>
        </form>
      </Panel>
    </Page>
  );
}
