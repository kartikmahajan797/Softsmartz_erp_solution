"use client";

import * as React from "react";
import Link from "next/link";
import { KeyRound, MoreHorizontal, Search, ShieldAlert, ShieldCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { PlatformPage } from "@/components/platform/platform-shell";
import { Avatar, StatCard } from "@/components/platform/p2-ui";
import { PasswordInput, SetPasswordDialog } from "@/components/platform/password-dialog";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Dialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/overlay";
import { passwordProblem, TENANT_ROLE_LABEL, type TenantUser, type TenantUserRole, usePlatform } from "@/lib/store/platform";
import { cn, formatDateTime } from "@/lib/utils";

const ROLES = Object.keys(TENANT_ROLE_LABEL) as TenantUserRole[];
const STATUS: Record<TenantUser["status"], { tone: Tone; label: string }> = {
  active: { tone: "success", label: "Active" },
  invited: { tone: "warning", label: "No password yet" },
  disabled: { tone: "neutral", label: "Disabled" },
};

export default function UserManagementPage() {
  const users = usePlatform((s) => s.tenantUsers);
  const tenants = usePlatform((s) => s.tenants);
  const updateUser = usePlatform((s) => s.updateTenantUser);
  const setPassword = usePlatform((s) => s.setTenantUserPassword);

  const [q, setQ] = React.useState("");
  const [tenantF, setTenantF] = React.useState("");
  const [roleF, setRoleF] = React.useState("");
  const [adding, setAdding] = React.useState<{ tenantId?: string; role?: TenantUserRole } | null>(null);
  const [editing, setEditing] = React.useState<TenantUser | null>(null);
  const [pwFor, setPwFor] = React.useState<TenantUser | null>(null);

  const tenantName = (id: string) => tenants.find((t) => t.id === id)?.shortName ?? id;
  const rows = users.filter((u) => {
    const s = q.trim().toLowerCase();
    return (!tenantF || u.tenantId === tenantF) && (!roleF || u.role === roleF) && (!s || `${u.name} ${u.email} ${tenantName(u.tenantId)}`.toLowerCase().includes(s));
  });

  const admins = users.filter((u) => u.role === "owner" && u.status !== "disabled");
  const noPassword = users.filter((u) => u.status !== "disabled" && !u.hasPassword);

  const toggle = (u: TenantUser) => {
    const next = u.status === "disabled" ? "active" : "disabled";
    updateUser(u.id, { status: next }).then(() => toast(next === "disabled" ? `${u.name} disabled and signed out` : `${u.name} re-enabled`), () => undefined);
  };

  return (
    <PlatformPage
      title="User management"
      subtitle="Tenant users and each tenant's super admin. Set or reset passwords here; every change is in the audit log."
      crumbs={[{ label: "Platform", href: "/platform" }, { label: "User management" }]}
      actions={<Button variant="primary" disabled={!tenants.length} onClick={() => setAdding({})}><UserPlus /> Add user</Button>}
    >
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Tenant users" value={users.filter((u) => u.status !== "disabled").length} hint={`${users.filter((u) => u.status === "disabled").length} disabled`} />
        <StatCard label="Tenant super admins" value={admins.length} hint={`across ${tenants.length} tenant${tenants.length === 1 ? "" : "s"}`} tone="success" />
        <StatCard label="Without a password" value={noPassword.length} hint="Cannot sign in yet" tone={noPassword.length ? "warning" : undefined} />
        <StatCard label="Signed in at least once" value={users.filter((u) => u.lastLogin).length} hint="Any time" />
      </div>

      {/* Tenant super admins: one row per tenant */}
      <section className="mb-4 overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
        <header className="flex items-center gap-2 border-b border-line px-5 py-3">
          <ShieldCheck className="size-4 text-primary-600" />
          <div>
            <h2 className="text-sm font-semibold">Tenant super admins</h2>
            <p className="mt-0.5 text-xs text-ink-3">The owner account of each tenant has full admin rights inside its workspace.</p>
          </div>
        </header>
        {tenants.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-ink-3">No tenants yet. <Link href="/platform/tenants/new" className="font-medium text-primary-700 hover:underline">Onboard a tenant</Link> to create its super admin.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="bg-surface-2 text-xs text-ink-3">
                  {["Tenant", "Super admin", "Password", "Last sign-in", ""].map((h) => <th key={h} className="h-10 px-4 text-left font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {tenants.map((t) => {
                  const owners = users.filter((u) => u.tenantId === t.id && u.role === "owner" && u.status !== "disabled");
                  if (!owners.length) {
                    return (
                      <tr key={t.id} className="border-t border-line">
                        <td className="px-4 py-2.5"><Link href={`/platform/tenants/${t.id}`} className="font-medium hover:text-primary-700 hover:underline">{t.shortName}</Link></td>
                        <td className="px-4 py-2.5 text-danger" colSpan={3}><span className="flex items-center gap-1.5"><ShieldAlert className="size-4" /> No active super admin</span></td>
                        <td className="px-4 py-2.5 text-right"><Button size="sm" onClick={() => setAdding({ tenantId: t.id, role: "owner" })}>Add super admin</Button></td>
                      </tr>
                    );
                  }
                  return owners.map((u, i) => (
                    <tr key={u.id} className="border-t border-line">
                      <td className="px-4 py-2.5">{i === 0 && <Link href={`/platform/tenants/${t.id}`} className="font-medium hover:text-primary-700 hover:underline">{t.shortName}</Link>}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{u.name}</div>
                        <div className="text-xs text-ink-3">{u.email}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        {u.hasPassword ? <span className="text-ink-2">Set {u.passwordSetAt ? formatDateTime(u.passwordSetAt) : ""}</span> : <Badge tone="warning">Not set</Badge>}
                      </td>
                      <td className="px-4 py-2.5 text-ink-2">{u.lastLogin ? formatDateTime(u.lastLogin) : "Never"}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Button size="sm" variant={u.hasPassword ? "secondary" : "primary"} onClick={() => setPwFor(u)}>
                          <KeyRound /> {u.hasPassword ? "Reset password" : "Set password"}
                        </Button>
                      </td>
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* All tenant users */}
      <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <h2 className="mr-auto text-sm font-semibold">All tenant users</h2>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, tenant" className="w-60 pl-8" aria-label="Search users" />
          </div>
          <Select value={tenantF} onChange={(e) => setTenantF(e.target.value)} aria-label="Filter by tenant" className="w-44">
            <option value="">All tenants</option>
            {tenants.map((t) => <option key={t.id} value={t.id}>{t.shortName}</option>)}
          </Select>
          <Select value={roleF} onChange={(e) => setRoleF(e.target.value)} aria-label="Filter by role" className="w-44">
            <option value="">All roles</option>
            {ROLES.map((r) => <option key={r} value={r}>{TENANT_ROLE_LABEL[r]}</option>)}
          </Select>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="bg-surface-2 text-xs text-ink-3">
                {["User", "Tenant", "Role", "Status", "Password", "Last sign-in", ""].map((h) => <th key={h} className="h-10 px-4 text-left font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-3">{users.length ? "No users match these filters." : "No tenant users yet."}</td></tr>
              )}
              {rows.map((u) => (
                <tr key={u.id} className={cn("border-t border-line", u.status === "disabled" && "opacity-55")}>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={u.name} />
                      <div className="leading-tight">
                        <div className="font-medium">{u.name}</div>
                        <div className="text-xs text-ink-3">{u.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-ink-2">{tenantName(u.tenantId)}</td>
                  <td className="px-4 py-2.5"><Badge tone={u.role === "owner" ? "warning" : "brand"} dot={false}>{TENANT_ROLE_LABEL[u.role]}</Badge></td>
                  <td className="px-4 py-2.5"><Badge tone={STATUS[u.status].tone}>{STATUS[u.status].label}</Badge></td>
                  <td className="px-4 py-2.5 text-ink-2">{u.hasPassword ? (u.passwordSetAt ? formatDateTime(u.passwordSetAt) : "Set") : "—"}</td>
                  <td className="px-4 py-2.5 text-ink-2">{u.lastLogin ? formatDateTime(u.lastLogin) : "Never"}</td>
                  <td className="px-4 py-2.5 text-right">
                    <Menu>
                      <MenuTrigger asChild>
                        <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${u.name}`}><MoreHorizontal /></Button>
                      </MenuTrigger>
                      <MenuContent className="w-52">
                        <MenuItem onSelect={() => setPwFor(u)}>{u.hasPassword ? "Reset password" : "Set password"}</MenuItem>
                        <MenuItem onSelect={() => setEditing(u)}>Edit name & role</MenuItem>
                        <MenuSeparator />
                        <MenuItem danger={u.status !== "disabled"} onSelect={() => toggle(u)}>
                          {u.status === "disabled" ? "Re-enable account" : "Disable account"}
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {adding && <AddUserDialog preset={adding} onClose={() => setAdding(null)} />}
      {editing && <EditUserDialog key={editing.id} user={editing} onClose={() => setEditing(null)} />}
      <SetPasswordDialog
        open={!!pwFor}
        onOpenChange={(o) => { if (!o) setPwFor(null); }}
        name={pwFor?.name ?? ""}
        context={pwFor ? `${TENANT_ROLE_LABEL[pwFor.role]} · ${tenantName(pwFor.tenantId)} · signs them out everywhere` : undefined}
        onSave={(p) => setPassword(pwFor!.id, p)}
      />
    </PlatformPage>
  );
}

/** Mounted only while open, so its fields start from the preset each time. */
function AddUserDialog({ preset, onClose }: { preset: { tenantId?: string; role?: TenantUserRole }; onClose: () => void }) {
  const tenants = usePlatform((s) => s.tenants);
  const addUser = usePlatform((s) => s.addTenantUser);
  const [tenantId, setTenantId] = React.useState(preset.tenantId ?? "");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<TenantUserRole>(preset.role ?? "manager");
  const [password, setPassword] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!tenantId) e.tenant = "Choose a tenant";
    if (!name.trim()) e.name = "Required";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) e.email = "Enter a valid email";
    if (password) {
      const p = passwordProblem(password);
      if (p) e.password = p;
    }
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await addUser(tenantId, { name: name.trim(), email: email.trim().toLowerCase(), role, password: password || undefined });
      toast.success(`${name.trim()} added`, { description: password ? "They can sign in now with the password you set" : "Set a password before they can sign in" });
      onClose();
    } catch {
      // error toast shown by the store
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title="Add tenant user"
      description="Choose “Tenant super admin” to give full admin rights in that tenant's workspace"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>{busy ? "Adding…" : "Add user"}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Tenant" required layout="vertical" htmlFor="au-t" error={errors.tenant}>
          <Select id="au-t" value={tenantId} onChange={(e) => setTenantId(e.target.value)} aria-invalid={!!errors.tenant}>
            <option value="">Choose a tenant…</option>
            {tenants.map((t) => <option key={t.id} value={t.id}>{t.shortName}</option>)}
          </Select>
        </Field>
        <Field label="Full name" required layout="vertical" htmlFor="au-n" error={errors.name}>
          <Input id="au-n" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} />
        </Field>
        <Field label="Email (used to sign in)" required layout="vertical" htmlFor="au-e" error={errors.email}>
          <Input id="au-e" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} />
        </Field>
        <Field label="Role" layout="vertical" htmlFor="au-r">
          <Select id="au-r" value={role} onChange={(e) => setRole(e.target.value as TenantUserRole)}>
            {ROLES.map((r) => <option key={r} value={r}>{TENANT_ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
        <Field label="Password" layout="vertical" htmlFor="au-p" error={errors.password} hint="Optional — leave empty to set it later. At least 10 characters with letters and numbers.">
          <PasswordInput id="au-p" value={password} onChange={setPassword} invalid={!!errors.password} />
        </Field>
      </div>
    </Dialog>
  );
}

function EditUserDialog({ user, onClose }: { user: TenantUser; onClose: () => void }) {
  const updateUser = usePlatform((s) => s.updateTenantUser);
  const [name, setName] = React.useState(user.name);
  const [role, setRole] = React.useState<TenantUserRole>(user.role);
  const [busy, setBusy] = React.useState(false);

  const save = async () => {
    if (!name.trim()) return toast.error("Name is required");
    const patch: { name?: string; role?: TenantUserRole } = {};
    if (name.trim() !== user.name) patch.name = name.trim();
    if (role !== user.role) patch.role = role;
    if (!Object.keys(patch).length) return onClose();
    setBusy(true);
    try {
      await updateUser(user.id, patch);
      toast.success("User updated");
      onClose();
    } catch {
      // error toast shown by the store
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title={`Edit ${user.name}`}
      description={user.email}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Full name" required layout="vertical" htmlFor="eu-n">
          <Input id="eu-n" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Role" layout="vertical" htmlFor="eu-r" hint={user.role === "owner" ? "A tenant must keep at least one active super admin." : undefined}>
          <Select id="eu-r" value={role} onChange={(e) => setRole(e.target.value as TenantUserRole)}>
            {ROLES.map((r) => <option key={r} value={r}>{TENANT_ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
