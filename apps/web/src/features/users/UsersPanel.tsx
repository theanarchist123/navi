import { useState, type FormEvent } from "react";
import { createUserPayloadSchema, updateUserPayloadSchema, type ManagedUser, type UserAdminData, type UserMembershipInput } from "@opshub/contracts";
import { ErrorState, LoadingState } from "../../components/feedback";
import { DataTable } from "../../components/tables/DataTable";
import { Badge, Button, Panel, SelectField, TextField } from "../../components/ui";
import { useAsync } from "../../hooks/useAsync";
import { toRequestError } from "../../lib/api";
import { usersApi } from "../../services";
import { notify } from "../../stores/toast";

/** Account list with create and edit. Only render for platform administrators; the API enforces it too. */
export function UsersPanel() {
  const data = useAsync(() => usersApi.list(), []);
  const [editing, setEditing] = useState<ManagedUser | "new" | null>(null);
  const siteName = (id: string) => data.data?.sites.find((s) => s.id === id)?.name ?? "Unknown site";

  if (data.error) return <ErrorState error={data.error} onRetry={data.reload} />;
  if (!data.data) return <LoadingState />;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button variant="primary" onClick={() => setEditing("new")}>Add user</Button>
      </div>
      {editing && (
        <UserForm
          key={editing === "new" ? "new" : editing.id}
          user={editing === "new" ? null : editing}
          sites={data.data.sites}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            data.reload();
          }}
        />
      )}
      <DataTable
        caption="Users"
        rows={data.data.users}
        rowKey={(u) => u.id}
        emptyTitle="No users"
        columns={[
          { key: "name", header: "Name", render: (u) => <span className="font-medium">{u.displayName}</span> },
          { key: "email", header: "Email", render: (u) => u.email },
          {
            key: "access",
            header: "Access",
            render: (u) => (u.isPlatformAdmin ? "All sites (platform admin)" : u.memberships.map((m) => `${siteName(m.siteId)}: ${m.role}`).join(", ") || "No sites"),
          },
          { key: "status", header: "Status", render: (u) => (u.isActive ? <Badge tone="success">Active</Badge> : <Badge>Deactivated</Badge>) },
          { key: "edit", header: "", render: (u) => <Button onClick={() => setEditing(u)} aria-label={`Edit ${u.displayName}`}>Edit</Button> },
        ]}
      />
    </div>
  );
}

function UserForm({ user, sites, onSaved, onCancel }: { user: ManagedUser | null; sites: UserAdminData["sites"]; onSaved: () => void; onCancel: () => void }) {
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [password, setPassword] = useState("");
  const [isActive, setIsActive] = useState(user?.isActive ?? true);
  const [roles, setRoles] = useState<Record<string, string>>(Object.fromEntries((user?.memberships ?? []).map((m) => [m.siteId, m.role])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const memberships: UserMembershipInput[] = Object.entries(roles).filter(([, role]) => role).map(([siteId, role]) => ({ siteId, role }));
    const parsed = user
      ? updateUserPayloadSchema.safeParse({ displayName, isActive, password: password || undefined, memberships: user.isPlatformAdmin ? undefined : memberships })
      : createUserPayloadSchema.safeParse({ displayName, email, password, memberships });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the form");
    setSaving(true);
    try {
      if (user) await usersApi.update(user.id, parsed.data);
      else await usersApi.create(createUserPayloadSchema.parse(parsed.data));
      notify.success(user ? "User updated" : "User created");
      onSaved();
    } catch (err) {
      setError(toRequestError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title={user ? `Edit ${user.displayName}` : "New user"}>
      <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
        <TextField label="Name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        <TextField label="Email" type="email" value={email} disabled={Boolean(user)} onChange={(e) => setEmail(e.target.value)} />
        <TextField label={user ? "New password (leave blank to keep)" : "Temporary password"} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {user && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Account active
          </label>
        )}
        {user?.isPlatformAdmin ? (
          <p className="text-sm text-muted sm:col-span-2">Platform administrators have access to every site.</p>
        ) : (
          sites.map((site) => (
            <SelectField key={site.id} label={`Role at ${site.name}`} value={roles[site.id] ?? ""} onChange={(e) => setRoles((r) => ({ ...r, [site.id]: e.target.value }))}>
              <option value="">No access</option>
              {site.roles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </SelectField>
          ))
        )}
        {error && <p role="alert" className="text-sm text-danger sm:col-span-2">{error}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>{user ? "Save changes" : "Create user"}</Button>
        </div>
      </form>
    </Panel>
  );
}
