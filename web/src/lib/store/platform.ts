"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { toast } from "sonner";

/*
 * Platform (super-admin) data: the SaaS operator's view across all tenants.
 * Arch §9.4 provisioning (G4), §9.5 entitlements (G8), G17 support console, G21 subscription billing.
 */

export type PlanKey = "starter" | "growth" | "pro";
export type TenantStage = "signed" | "provisioning" | "configuring" | "data_migration" | "training" | "live" | "churned";
export type TenantStatus = "trial" | "active" | "past_due" | "suspended" | "offboarding";
export type IndustryTemplate = "cnc_job_shop" | "fabrication" | "plastics" | "auto_components" | "blank";

export interface PlanDef {
  key: PlanKey;
  name: string;
  monthly: number;
  tagline: string;
  limits: { users: number; terminals: number; whatsapp: number; storageGb: number };
  features: string[];
}

export const FEATURES: { key: string; label: string; group: string }[] = [
  { key: "core.erp", label: "Sales, purchase & inventory", group: "Core" },
  { key: "gst.einvoice", label: "e-Invoice & e-way bill", group: "Core" },
  { key: "mfg.bom", label: "BOM, routing & work orders", group: "Manufacturing" },
  { key: "mfg.costing", label: "Order costing & profitability", group: "Manufacturing" },
  { key: "jobwork", label: "Job-work & ITC-04", group: "Manufacturing" },
  { key: "shopfloor.offline", label: "Offline operator app", group: "Shop floor" },
  { key: "notify.whatsapp", label: "WhatsApp notifications & reminders", group: "Integrations" },
  { key: "tally.export", label: "Tally export", group: "Integrations" },
  { key: "hr.people", label: "People (attendance, roster, payroll inputs)", group: "Add-ons" },
  { key: "ai.import", label: "AI smart import (beta)", group: "Add-ons" },
  { key: "reports.advanced", label: "Advanced reports & scheduling", group: "Add-ons" },
];

export const PLANS: Record<PlanKey, PlanDef> = {
  starter: {
    key: "starter", name: "Starter", monthly: 7900, tagline: "Inventory, sales, purchase and GST billing",
    limits: { users: 3, terminals: 3, whatsapp: 500, storageGb: 10 },
    features: ["core.erp", "gst.einvoice", "tally.export"],
  },
  growth: {
    key: "growth", name: "Growth", monthly: 14900, tagline: "Full manufacturing with job-work and costing",
    limits: { users: 5, terminals: 10, whatsapp: 2000, storageGb: 25 },
    features: ["core.erp", "gst.einvoice", "tally.export", "mfg.bom", "mfg.costing", "jobwork", "shopfloor.offline", "notify.whatsapp"],
  },
  pro: {
    key: "pro", name: "Pro", monthly: 24900, tagline: "Higher limits, priority support, advanced reports",
    limits: { users: 15, terminals: 25, whatsapp: 10000, storageGb: 100 },
    features: ["core.erp", "gst.einvoice", "tally.export", "mfg.bom", "mfg.costing", "jobwork", "shopfloor.offline", "notify.whatsapp", "hr.people", "reports.advanced"],
  },
};

export const TEMPLATES: Record<IndustryTemplate, { label: string; seeds: string }> = {
  cnc_job_shop: { label: "CNC job shop", seeds: "Turning/milling routings, CNC work centres, scrap reasons, 2 shifts" },
  fabrication: { label: "Fabrication", seeds: "Cutting/welding/painting routings, weight-based UoM, job-work to galvanisers" },
  plastics: { label: "Plastics moulding", seeds: "Mould master, shot-based routings, regrind by-product, 3 shifts" },
  auto_components: { label: "Auto components (tier-2/3)", seeds: "Customer schedules, PPAP fields, heat-treatment & plating job-work" },
  blank: { label: "Blank", seeds: "Only Indian defaults: UoM, states, GST rates" },
};

export const STAGES: { key: TenantStage; label: string }[] = [
  { key: "signed", label: "Signed" },
  { key: "provisioning", label: "Provisioning" },
  { key: "configuring", label: "Configuring" },
  { key: "data_migration", label: "Data migration" },
  { key: "training", label: "Training" },
  { key: "live", label: "Live" },
];

export interface ChecklistItem {
  key: string;
  label: string;
  done: boolean;
}

export const CHECKLIST: { key: string; label: string }[] = [
  { key: "invite", label: "Owner invite accepted & 2FA on" },
  { key: "company", label: "Company, GSTIN & FY confirmed" },
  { key: "template", label: "Industry template applied" },
  { key: "masters", label: "Items, parties & BOMs imported" },
  { key: "opening", label: "Opening stock & AR/AP loaded" },
  { key: "gsp", label: "GSP connected (e-invoice / e-way)" },
  { key: "terminals", label: "Shop-floor terminals registered" },
  { key: "training", label: "Operators & office users trained" },
  { key: "golive", label: "First invoice posted (go-live)" },
];

export interface TenantUserSummary {
  name: string;
  email: string;
  role: string;
  lastActive: string;
  twoFactor: boolean;
  status?: "invited" | "active" | "disabled";
  phone?: string;
}

export interface CompanyContact {
  name: string;
  email: string;
  phone: string;
}

export interface TenantAddress {
  line1: string;
  line2: string;
  postalCode: string;
}

export interface SupportGrant {
  id: string;
  tenantId: string;
  grantedBy: string;
  scope: "read_only" | "configure";
  reason: string;
  from: string;
  until: string;
  status: "requested" | "active" | "expired" | "revoked" | "denied";
  requestedBy: string;
  reminderCount?: number;
  remindedAt?: string;
}

export interface ImpersonationSession {
  id: string;
  tenantId: string;
  staff: string;
  grantId: string;
  startedAt: string;
  endedAt?: string;
  actions: number;
  reason: string;
}

export interface Tenant {
  id: string;
  code: string;
  name: string;
  shortName: string;
  gstin: string;
  city: string;
  state: string;
  companyContact?: CompanyContact;
  address?: TenantAddress;
  primaryAdmin?: TenantUserSummary & { invitedAt: string };
  inviteResendCount?: number;
  sandboxRequested?: boolean;
  turnoverBand: string;
  template: IndustryTemplate;
  plan: PlanKey;
  cycle: "monthly" | "annual";
  status: TenantStatus;
  stage: TenantStage;
  owner: { name: string; email: string; phone: string };
  inviteStatus: "pending" | "accepted" | "expired";
  onboardingManager: string;
  onboardingFee: number;
  signedOn: string;
  goLiveTarget: string;
  wentLiveOn?: string;
  region: "ap-south-1";
  /** Feature flag overrides on top of plan entitlements (true = forced on, false = forced off). */
  overrides: Record<string, boolean>;
  usage: { users: number; terminals: number; whatsapp: number; storageGb: number; invoicesMtd: number; productionEventsMtd: number };
  checklist: ChecklistItem[];
  users: TenantUserSummary[];
  health: "healthy" | "at_risk" | "critical";
  lastActive: string;
  notes: string;
}

export function isPlatformTenant(value: unknown): value is Tenant {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const owner = record.owner;
  return (
    typeof record.id === "string" &&
    typeof record.code === "string" &&
    typeof record.name === "string" &&
    typeof record.shortName === "string" &&
    typeof record.gstin === "string" &&
    typeof record.city === "string" &&
    typeof record.state === "string" &&
    typeof record.turnoverBand === "string" &&
    typeof record.template === "string" &&
    record.template in TEMPLATES &&
    typeof record.plan === "string" &&
    record.plan in PLANS &&
    (record.cycle === "monthly" || record.cycle === "annual") &&
    ["trial", "active", "past_due", "suspended", "offboarding"].includes(String(record.status)) &&
    ["signed", "provisioning", "configuring", "data_migration", "training", "live", "churned"].includes(String(record.stage)) &&
    typeof owner === "object" && owner !== null &&
    typeof (owner as Record<string, unknown>).name === "string" &&
    typeof (owner as Record<string, unknown>).email === "string" &&
    typeof (owner as Record<string, unknown>).phone === "string" &&
    typeof record.inviteStatus === "string" &&
    typeof record.onboardingManager === "string" &&
    typeof record.onboardingFee === "number" &&
    typeof record.signedOn === "string" &&
    typeof record.goLiveTarget === "string" &&
    record.region === "ap-south-1" &&
    typeof record.overrides === "object" && record.overrides !== null &&
    typeof record.usage === "object" && record.usage !== null &&
    Array.isArray(record.checklist) &&
    Array.isArray(record.users) &&
    typeof record.health === "string" &&
    typeof record.lastActive === "string" &&
    typeof record.notes === "string"
  );
}

export interface SubscriptionInvoice {
  id: string;
  number: string;
  tenantId: string;
  date: string;
  dueDate: string;
  period: string;
  description: string;
  amount: number;
  gst: number;
  status: "paid" | "due" | "overdue" | "draft" | "void";
  paidOn?: string;
}

export interface PlatformStaff {
  id: string;
  name: string;
  email: string;
  role: "super_admin" | "onboarding" | "support" | "billing";
  twoFactor: "hardware_key" | "totp";
  lastActive: string;
  status: "active" | "disabled";
  /** Invited but has not signed in yet. */
  invited?: boolean;
  hasPassword?: boolean;
}

/* ---------------- Tenant users ---------------- */

export type TenantUserRole = "owner" | "manager" | "production" | "store" | "accountant" | "sales";

export const TENANT_ROLE_LABEL: Record<TenantUserRole, string> = {
  owner: "Tenant super admin",
  manager: "Plant manager",
  production: "Production head",
  store: "Store keeper",
  accountant: "Accountant",
  sales: "Sales & purchase",
};

export interface TenantUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: TenantUserRole;
  status: "invited" | "active" | "disabled";
  hasPassword: boolean;
  passwordSetAt: string;
  lastLogin: string;
  createdAt: string;
}

/** Same policy as the API: 10–128 characters with letters and numbers. */
export function passwordProblem(p: string): string | null {
  if (p.length < 10) return "Use at least 10 characters";
  if (p.length > 128) return "Use at most 128 characters";
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return "Use letters and numbers";
  return null;
}

/** Random strong password for handing over to a user. */
export function generatePassword(length = 14) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#%";
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = Array.from(bytes, (b) => chars[b % chars.length]).join("");
  if (!/\d/.test(out)) out = out.slice(0, -1) + "7";
  if (!/[A-Za-z]/.test(out)) out = "K" + out.slice(1);
  return out;
}

export interface PlatformAudit {
  id: string;
  at: string;
  staff: string;
  action: string;
  tenantId?: string;
  detail: string;
}

export interface ServiceHealth {
  key: string;
  name: string;
  kind: "integration" | "queue" | "infra";
  status: "operational" | "degraded" | "down";
  metric: string;
  detail: string;
}

export const STAFF_ROLE_LABEL: Record<PlatformStaff["role"], string> = {
  super_admin: "Super admin",
  onboarding: "Onboarding",
  support: "Support",
  billing: "Billing",
};

/* ---------------- API ---------------- */

/** The signed-in platform staff member, as returned by the API. */
export interface PlatformIdentity {
  id: string;
  name: string;
  email: string;
  role: PlatformStaff["role"];
}

interface PlatformSnapshot {
  me: PlatformIdentity;
  plans: Record<PlanKey, Pick<PlanDef, "key" | "monthly" | "features">>;
  tenants: Tenant[];
  invoices: SubscriptionInvoice[];
  grants: SupportGrant[];
  sessions: ImpersonationSession[];
  staff: PlatformStaff[];
  audit: PlatformAudit[];
  health: ServiceHealth[];
  tenantUsers: TenantUser[];
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1/platform/${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof result === "object" && result !== null && "message" in result ? String((result as { message: unknown }).message) : "";
    throw new Error(message || `Platform API request failed (${response.status})`);
  }
  return result as T;
}

/* ---------------- Store ---------------- */

export interface NewTenantInput {
  name: string;
  shortName: string;
  gstin: string;
  city: string;
  state: string;
  companyContact: CompanyContact;
  address: TenantAddress;
  turnoverBand: string;
  template: IndustryTemplate;
  plan: PlanKey;
  cycle: "monthly" | "annual";
  owner: { name: string; email: string; phone: string };
  onboardingManager: string;
  onboardingFee: number;
  goLiveTarget: string;
  sandbox: boolean;
}

interface PlatformState {
  /** Plan catalogue: names and limits from PLANS, price and modules as saved on the server. */
  plans: Record<PlanKey, PlanDef>;
  me: PlatformIdentity | null;
  loaded: boolean;
  tenants: Tenant[];
  invoices: SubscriptionInvoice[];
  grants: SupportGrant[];
  sessions: ImpersonationSession[];
  staff: PlatformStaff[];
  audit: PlatformAudit[];
  health: ServiceHealth[];
  tenantUsers: TenantUser[];
  /** Active support session (consent-based). */
  impersonating: { tenantId: string; sessionId?: string; staff: string; scope: SupportGrant["scope"]; until: string } | null;
  /** Load every console dataset from the platform API. */
  load: () => Promise<void>;
  mergeApiTenants: (tenants: Tenant[]) => void;
  updatePlan: (key: PlanKey, patch: Partial<Pick<PlanDef, "monthly" | "features">>, by: string) => Promise<void>;
  resendInvite: (id: string, by: string) => Promise<void>;
  /* The `by` arguments are kept for call-site compatibility; the API records the signed-in staff member. */
  updateTenant: (id: string, patch: Partial<Tenant>, by: string, action: string, detail: string) => Promise<void>;
  setStage: (id: string, stage: TenantStage, by: string) => Promise<void>;
  toggleChecklist: (id: string, key: string) => Promise<void>;
  setOverride: (id: string, feature: string, value: boolean | null, by: string) => Promise<void>;
  requestGrant: (g: Omit<SupportGrant, "id" | "status" | "grantedBy">) => Promise<void>;
  decideGrant: (id: string, approve: boolean, by: string) => Promise<void>;
  setGrantWindow: (id: string, from: string, until: string) => Promise<void>;
  revokeGrant: (id: string, by: string) => Promise<void>;
  startImpersonation: (grantId: string, staff: string) => Promise<void>;
  endImpersonation: () => Promise<void>;
  addInvoice: (inv: Omit<SubscriptionInvoice, "id" | "number">) => Promise<void>;
  setInvoiceStatus: (id: string, status: SubscriptionInvoice["status"]) => Promise<void>;
  inviteStaff: (s: { name: string; email: string; role: PlatformStaff["role"] }) => Promise<void>;
  setStaffStatus: (id: string, status: PlatformStaff["status"]) => Promise<void>;
  revokeStaffSessions: (id: string) => Promise<void>;
  log: (staff: string, action: string, detail: string, tenantId?: string) => Promise<void>;
  addTenantUser: (tenantId: string, u: { name: string; email: string; role: TenantUserRole; password?: string }) => Promise<void>;
  updateTenantUser: (id: string, patch: { name?: string; role?: TenantUserRole; status?: "active" | "disabled" }) => Promise<void>;
  setTenantUserPassword: (id: string, password: string) => Promise<void>;
  setStaffPassword: (id: string, password: string) => Promise<void>;
}

const now = () => new Date().toISOString().slice(0, 19);

export const usePlatform = create<PlatformState>()(
  persist(
    (set, get) => {
      /** Apply an optimistic change, send it to the API, then reload from the server (rolls back on failure). */
      const mutate = async (optimistic: (s: PlatformState) => Partial<PlatformState>, request: () => Promise<unknown>) => {
        set((s) => optimistic(s));
        try {
          await request();
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Could not save the change");
          throw error;
        } finally {
          await get().load().catch(() => undefined);
        }
      };
      const patchTenant = (id: string, patch: Partial<Tenant>, action: string, detail: string) =>
        mutate(
          (s) => ({ tenants: s.tenants.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
          () => api(`tenants/${encodeURIComponent(id)}`, "PATCH", { patch, action, detail }),
        );

      return {
        plans: PLANS,
        me: null,
        loaded: false,
        tenants: [],
        invoices: [],
        grants: [],
        sessions: [],
        staff: [],
        audit: [],
        health: [],
        tenantUsers: [],
        impersonating: null,

        load: async () => {
          const { plans: savedPlans, ...snap } = await api<PlatformSnapshot>("state");
          const plans = Object.fromEntries(
            (Object.keys(PLANS) as PlanKey[]).map((k) => [k, { ...PLANS[k], ...(savedPlans?.[k] ? { monthly: savedPlans[k].monthly, features: savedPlans[k].features } : {}) }]),
          ) as Record<PlanKey, PlanDef>;
          set({ ...snap, plans, loaded: true });
        },

        mergeApiTenants: (apiTenants) =>
          set((s) => {
            const apiIds = new Set(apiTenants.map((t) => t.id));
            return { tenants: [...apiTenants, ...s.tenants.filter((t) => !apiIds.has(t.id))] };
          }),

        log: async (_staff, action, detail, tenantId) => {
          try {
            await api("audit", "POST", { action, detail, tenantId });
            await get().load();
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not write the audit entry");
          }
        },

        // Saved on the server, so tenants signing in get the plan's modules.
        updatePlan: (key, patch) => {
          const current = get().plans[key];
          const features = patch.features ? [...new Set(patch.features)] : current.features;
          const monthly = patch.monthly ?? current.monthly;
          return mutate(
            (s) => ({ plans: { ...s.plans, [key]: { ...s.plans[key], monthly, features } } }),
            () => api(`plans/${encodeURIComponent(key)}`, "PATCH", { monthly, features }),
          ).catch(() => undefined);
        },

        resendInvite: async (id) => {
          const t = get().tenants.find((x) => x.id === id);
          if (!t || t.inviteStatus === "accepted") return;
          await patchTenant(id, { inviteStatus: "pending" }, "tenant.invite.resent", `Owner invite re-sent to ${t.owner.email}`).catch(() => undefined);
        },

        updateTenant: (id, patch, _by, action, detail) => patchTenant(id, patch, action, detail).catch(() => undefined),

        setStage: async (id, stage) => {
          const t = get().tenants.find((x) => x.id === id);
          if (!t) return;
          await patchTenant(id, { stage }, "tenant.stage", `Moved ${t.shortName} to ${STAGES.find((s) => s.key === stage)?.label ?? stage}`).catch(() => undefined);
        },

        toggleChecklist: async (id, key) => {
          const t = get().tenants.find((x) => x.id === id);
          if (!t) return;
          const item = t.checklist.find((c) => c.key === key);
          const checklist = t.checklist.map((c) => (c.key === key ? { ...c, done: !c.done } : c));
          await patchTenant(id, { checklist }, "tenant.checklist", `${item?.done ? "Reopened" : "Completed"}: ${item?.label ?? key}`).catch(() => undefined);
        },

        setOverride: async (id, feature, value) => {
          const t = get().tenants.find((x) => x.id === id);
          if (!t) return;
          const overrides = { ...t.overrides };
          if (value === null) delete overrides[feature];
          else overrides[feature] = value;
          await patchTenant(id, { overrides }, "tenant.flag", `${value === null ? "Reset" : value ? "Enabled" : "Disabled"} ${feature} override`).catch(() => undefined);
        },

        requestGrant: (g) =>
          mutate(() => ({}), () => api("grants", "POST", { tenantId: g.tenantId, scope: g.scope, reason: g.reason, from: g.from, until: g.until })).catch(() => undefined),

        decideGrant: (id, approve) =>
          mutate(
            (s) => ({ grants: s.grants.map((x) => (x.id === id ? { ...x, status: approve ? "active" : "denied" } : x)) }),
            () => api(`grants/${encodeURIComponent(id)}`, "PATCH", { status: approve ? "active" : "denied" }),
          ).catch(() => undefined),

        setGrantWindow: (id, from, until) =>
          mutate(
            (s) => ({ grants: s.grants.map((x) => (x.id === id ? { ...x, from, until } : x)) }),
            () => api(`grants/${encodeURIComponent(id)}`, "PATCH", { from, until }),
          ).catch(() => undefined),

        revokeGrant: (id) => {
          const g = get().grants.find((x) => x.id === id);
          return mutate(
            (s) => ({
              grants: s.grants.map((x) => (x.id === id ? { ...x, status: "revoked" } : x)),
              impersonating: s.impersonating && g && s.impersonating.tenantId === g.tenantId ? null : s.impersonating,
            }),
            () => api(`grants/${encodeURIComponent(id)}`, "PATCH", { status: "revoked" }),
          ).catch(() => undefined);
        },

        startImpersonation: async (grantId, staff) => {
          const g = get().grants.find((x) => x.id === grantId);
          if (!g || g.status !== "active") return;
          try {
            const session = await api<ImpersonationSession>("sessions", "POST", { grantId });
            set({ impersonating: { tenantId: g.tenantId, sessionId: session.id, staff: get().me?.name ?? staff, scope: g.scope, until: g.until } });
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not start the support session");
          } finally {
            await get().load().catch(() => undefined);
          }
        },

        endImpersonation: async () => {
          const imp = get().impersonating;
          if (!imp) return;
          set({ impersonating: null });
          const open = get().sessions.find((x) => x.id === imp.sessionId) ?? get().sessions.find((x) => x.tenantId === imp.tenantId && !x.endedAt);
          if (!open) return;
          try {
            await api(`sessions/${encodeURIComponent(open.id)}/end`, "POST");
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not end the support session");
          } finally {
            await get().load().catch(() => undefined);
          }
        },

        addInvoice: (inv) =>
          mutate(() => ({}), () => api("invoices", "POST", inv)).catch(() => undefined),

        setInvoiceStatus: (id, status) =>
          mutate(
            (s) => ({ invoices: s.invoices.map((i) => (i.id === id ? { ...i, status, paidOn: status === "paid" ? now().slice(0, 10) : i.paidOn } : i)) }),
            () => api(`invoices/${encodeURIComponent(id)}`, "PATCH", { status }),
          ).catch(() => undefined),

        inviteStaff: (s) => mutate(() => ({}), () => api("staff", "POST", s)),

        setStaffStatus: (id, status) =>
          mutate(
            (s) => ({ staff: s.staff.map((x) => (x.id === id ? { ...x, status } : x)) }),
            () => api(`staff/${encodeURIComponent(id)}`, "PATCH", { status }),
          ),

        revokeStaffSessions: (id) => mutate(() => ({}), () => api(`staff/${encodeURIComponent(id)}/revoke-sessions`, "POST")),

        addTenantUser: (tenantId, u) => mutate(() => ({}), () => api(`tenants/${encodeURIComponent(tenantId)}/users`, "POST", u)),

        updateTenantUser: (id, patch) =>
          mutate(
            (s) => ({ tenantUsers: s.tenantUsers.map((u) => (u.id === id ? { ...u, ...patch } : u)) }),
            () => api(`users/${encodeURIComponent(id)}`, "PATCH", patch),
          ),

        setTenantUserPassword: (id, password) => mutate(() => ({}), () => api(`users/${encodeURIComponent(id)}/password`, "POST", { password })),

        setStaffPassword: (id, password) => mutate(() => ({}), () => api(`staff/${encodeURIComponent(id)}/password`, "POST", { password })),
      };
    },
    {
      name: "factory-erp-platform",
      // v2: data comes from the platform API; only the active support session is kept locally.
      version: 2,
      partialize: (s) => ({ impersonating: s.impersonating }),
      migrate: () => ({ impersonating: null }) as Partial<PlatformState>,
    },
  ),
);

/* ---------------- Selectors / helpers ---------------- */

export const planPrice = (plan: PlanKey, cycle: "monthly" | "annual", plans: Record<PlanKey, PlanDef> = PLANS) =>
  Math.round(plans[plan].monthly * (cycle === "annual" ? 0.85 : 1));

/** Plan entitlement merged with per-tenant overrides. */
export function featureOn(t: Tenant, feature: string, plans: Record<PlanKey, PlanDef> = PLANS) {
  if (feature in t.overrides) return t.overrides[feature];
  return plans[t.plan].features.includes(feature);
}

export const mrrOf = (t: Tenant, plans: Record<PlanKey, PlanDef> = PLANS) =>
  (t.status === "suspended" || t.stage === "churned" ? 0 : planPrice(t.plan, t.cycle, plans));

export const onboardingProgress = (t: Tenant) => Math.round((t.checklist.filter((c) => c.done).length / t.checklist.length) * 100);

/** The signed-in platform staff member (loaded from the API). */
export function useMe() {
  return usePlatform((s) => s.me);
}

/** Name of the signed-in staff member, for use in event handlers. */
export const currentStaffName = () => usePlatform.getState().me?.name ?? "Platform staff";
