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
<<<<<<< HEAD
  status: "active" | "disabled" | "invited";
  invited?: boolean;
  sessionsRevokedAt?: string;
  twoFactorResetAt?: string;
=======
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
>>>>>>> 093c36d (Refactor code structure and remove redundant sections for improved readability and maintainability)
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
  tenants: Tenant[];
  invoices: SubscriptionInvoice[];
  grants: SupportGrant[];
  sessions: ImpersonationSession[];
  staff: PlatformStaff[];
  audit: PlatformAudit[];
  health: ServiceHealth[];
  tenantUsers: TenantUser[];
}

<<<<<<< HEAD
const seedInvoices: SubscriptionInvoice[] = [
  { id: "si1", number: "FE/SUB/26-27/0418", tenantId: "t_01", date: "2026-10-01", dueDate: "2026-10-15", period: "Oct 2026", description: "Growth plan · annual (monthly instalment)", amount: 14900 * 0.85 * 1, gst: 14900 * 0.85 * 0.18, status: "due" },
  { id: "si2", number: "FE/SUB/26-27/0419", tenantId: "t_02", date: "2026-10-01", dueDate: "2026-10-15", period: "Oct 2026", description: "Growth plan · monthly", amount: 14900, gst: 2682, status: "paid", paidOn: "2026-10-02" },
  { id: "si3", number: "FE/SUB/26-27/0420", tenantId: "t_03", date: "2026-10-01", dueDate: "2026-10-15", period: "Oct 2026", description: "Pro plan · annual (monthly instalment)", amount: 21165, gst: 3809.7, status: "due" },
  { id: "si4", number: "FE/SUB/26-27/0398", tenantId: "t_07", date: "2026-09-01", dueDate: "2026-09-20", period: "Sep 2026", description: "Starter plan · monthly", amount: 7900, gst: 1422, status: "overdue" },
  { id: "si5", number: "FE/SUB/26-27/0421", tenantId: "t_04", date: "2026-09-12", dueDate: "2026-09-26", period: "Onboarding", description: "Onboarding package (template + migration + training)", amount: 50000, gst: 9000, status: "paid", paidOn: "2026-09-20" },
  { id: "si6", number: "FE/SUB/26-27/0422", tenantId: "t_05", date: "2026-09-25", dueDate: "2026-10-09", period: "Onboarding", description: "Onboarding package (premium)", amount: 75000, gst: 13500, status: "due" },
  { id: "si7", number: "FE/SUB/26-27/0423", tenantId: "t_06", date: "2026-09-30", dueDate: "2026-10-14", period: "Onboarding", description: "Onboarding package (starter)", amount: 25000, gst: 4500, status: "draft" },
  { id: "si8", number: "FE/SUB/26-27/0391", tenantId: "t_01", date: "2026-09-01", dueDate: "2026-09-15", period: "Sep 2026", description: "Growth plan · annual (monthly instalment)", amount: 12665, gst: 2279.7, status: "paid", paidOn: "2026-09-05" },
  { id: "si9", number: "FE/SUB/26-27/0392", tenantId: "t_07", date: "2026-08-01", dueDate: "2026-08-20", period: "Aug 2026", description: "Starter plan · monthly", amount: 7900, gst: 1422, status: "paid", paidOn: "2026-08-24" },
];

const seedGrants: SupportGrant[] = [
  { id: "g5", tenantId: "t_01", grantedBy: "", scope: "read_only", reason: "Check People module data before Pro upgrade demo", from: "2026-10-02T15:00:00", until: "2026-10-03T15:00:00", status: "requested", requestedBy: "Pooja Nair" },
  { id: "g1", tenantId: "t_04", grantedBy: "K. Senthil Kumar", scope: "configure", reason: "Fix opening stock import and BOM routing", from: "2026-10-01T09:00:00", until: "2026-10-08T18:00:00", status: "active", requestedBy: "Arjun Mehta" },
  { id: "g2", tenantId: "t_03", grantedBy: "", scope: "read_only", reason: "Investigate IRN failures (GSP timeout)", from: "2026-10-02T10:00:00", until: "2026-10-03T10:00:00", status: "requested", requestedBy: "Kunal Shah" },
  { id: "g3", tenantId: "t_01", grantedBy: "Rajesh Agarwal", scope: "read_only", reason: "Tally export mismatch for August", from: "2026-09-05T11:00:00", until: "2026-09-06T11:00:00", status: "expired", requestedBy: "Kunal Shah" },
  { id: "g4", tenantId: "t_05", grantedBy: "Vikram Malhotra", scope: "configure", reason: "Apply auto-components template and approval rules", from: "2026-09-26T09:00:00", until: "2026-10-10T18:00:00", status: "active", requestedBy: "Pooja Nair" },
];

const seedSessions: ImpersonationSession[] = [
  { id: "is1", tenantId: "t_04", staff: "Arjun Mehta", grantId: "g1", startedAt: "2026-10-02T10:12:00", endedAt: "2026-10-02T10:58:00", actions: 23, reason: "Re-mapped opening stock columns" },
  { id: "is2", tenantId: "t_05", staff: "Pooja Nair", grantId: "g4", startedAt: "2026-10-01T15:00:00", endedAt: "2026-10-01T16:42:00", actions: 61, reason: "Template + approval rules" },
  { id: "is3", tenantId: "t_01", staff: "Kunal Shah", grantId: "g3", startedAt: "2026-09-05T11:20:00", endedAt: "2026-09-05T11:46:00", actions: 0, reason: "Read-only review of Tally vouchers" },
];

const seedStaff: PlatformStaff[] = [
  { id: "ps1", name: "Kartik Mahajan", email: "kartik@factoryerp.in", role: "super_admin", twoFactor: "hardware_key", lastActive: "2026-10-02T14:10:00", status: "active" },
  { id: "ps2", name: "Pooja Nair", email: "pooja@factoryerp.in", role: "onboarding", twoFactor: "hardware_key", lastActive: "2026-10-02T13:30:00", status: "active" },
  { id: "ps3", name: "Arjun Mehta", email: "arjun@factoryerp.in", role: "onboarding", twoFactor: "totp", lastActive: "2026-10-02T11:02:00", status: "active" },
  { id: "ps4", name: "Kunal Shah", email: "kunal@factoryerp.in", role: "support", twoFactor: "hardware_key", lastActive: "2026-10-02T10:15:00", status: "active" },
  { id: "ps5", name: "Divya Rao", email: "divya@factoryerp.in", role: "billing", twoFactor: "totp", lastActive: "2026-10-01T18:40:00", status: "active" },
];

const seedAudit: PlatformAudit[] = [
  { id: "pa1", at: "2026-10-02T13:30:00", staff: "Pooja Nair", action: "tenant.stage", tenantId: "t_05", detail: "Moved Bharat Forgings to Configuring" },
  { id: "pa2", at: "2026-10-02T10:12:00", staff: "Arjun Mehta", action: "support.session.start", tenantId: "t_04", detail: "Started configure session under grant g1" },
  { id: "pa3", at: "2026-10-02T10:00:00", staff: "Kunal Shah", action: "support.grant.request", tenantId: "t_03", detail: "Requested read-only access: IRN failures" },
  { id: "pa4", at: "2026-09-30T16:20:00", staff: "Kartik Mahajan", action: "tenant.create", tenantId: "t_06", detail: "Provisioned Krishna Engineering Works · Starter · CNC job shop template" },
  { id: "pa5", at: "2026-09-30T16:21:00", staff: "System", action: "tenant.invite.created", tenantId: "t_06", detail: "Prepared demo activation link; no email was sent" },
  { id: "pa6", at: "2026-09-26T09:00:00", staff: "Kartik Mahajan", action: "tenant.flag", tenantId: "t_05", detail: "Enabled ai.import (beta) override" },
];

const seedHealth: ServiceHealth[] = [
  { key: "gsp", name: "GSP (e-invoice / e-way)", kind: "integration", status: "degraded", metric: "96.2% success · 24h", detail: "IRP latency high since 09:00; retries succeeding" },
  { key: "bsp", name: "WhatsApp BSP", kind: "integration", status: "operational", metric: "99.9% delivered", detail: "Template quota 41% used" },
  { key: "sms", name: "SMS (DLT) / email", kind: "integration", status: "operational", metric: "99.7% delivered", detail: "" },
  { key: "q_gsp", name: "gsp queue", kind: "queue", status: "operational", metric: "4 waiting · 0 dead", detail: "" },
  { key: "q_pdf", name: "pdf queue", kind: "queue", status: "operational", metric: "0 waiting", detail: "" },
  { key: "q_sync", name: "shop-floor sync ingest", kind: "queue", status: "operational", metric: "~0.7 events/s", detail: "3 exceptions open across tenants" },
  { key: "db", name: "PostgreSQL (Multi-AZ)", kind: "infra", status: "operational", metric: "CPU 23% · PITR on", detail: "ap-south-1" },
  { key: "backup", name: "Backups", kind: "infra", status: "operational", metric: "Last 02:00 IST", detail: "35-day retention" },
];
=======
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
>>>>>>> 093c36d (Refactor code structure and remove redundant sections for improved readability and maintainability)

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
<<<<<<< HEAD
  plans: Record<PlanKey, PlanDef>;
=======
  me: PlatformIdentity | null;
  loaded: boolean;
>>>>>>> 093c36d (Refactor code structure and remove redundant sections for improved readability and maintainability)
  tenants: Tenant[];
  invoices: SubscriptionInvoice[];
  grants: SupportGrant[];
  sessions: ImpersonationSession[];
  staff: PlatformStaff[];
  audit: PlatformAudit[];
  health: ServiceHealth[];
<<<<<<< HEAD
  /** Active impersonation (support view inside the tenant app). */
  impersonating: { tenantId: string; staff: string; scope: SupportGrant["scope"]; until: string } | null;
  createTenant: (t: NewTenantInput, by: string) => Tenant;
  updatePlan: (key: PlanKey, patch: Partial<Pick<PlanDef, "monthly" | "features">>, by: string) => void;
  resendInvite: (id: string, by: string) => void;
  addStaff: (staff: PlatformStaff, by: string) => void;
  updateStaff: (id: string, patch: Partial<PlatformStaff>, by: string, action: string, detail: string) => void;
  updateTenant: (id: string, patch: Partial<Tenant>, by: string, action: string, detail: string) => void;
  setStage: (id: string, stage: TenantStage, by: string) => void;
  toggleChecklist: (id: string, key: string) => void;
  setOverride: (id: string, feature: string, value: boolean | null, by: string) => void;
  requestGrant: (g: Omit<SupportGrant, "id" | "status" | "grantedBy">) => void;
  decideGrant: (id: string, approve: boolean, by: string) => void;
  remindGrant: (id: string, by: string) => void;
  revokeGrant: (id: string, by: string) => void;
  startImpersonation: (grantId: string, staff: string) => void;
  endImpersonation: () => void;
  addInvoice: (inv: Omit<SubscriptionInvoice, "id" | "number">) => void;
  setInvoiceStatus: (id: string, status: SubscriptionInvoice["status"]) => void;
  log: (staff: string, action: string, detail: string, tenantId?: string) => void;
=======
  tenantUsers: TenantUser[];
  /** Active support session (consent-based). */
  impersonating: { tenantId: string; sessionId?: string; staff: string; scope: SupportGrant["scope"]; until: string } | null;
  /** Load every console dataset from the platform API. */
  load: () => Promise<void>;
  mergeApiTenants: (tenants: Tenant[]) => void;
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
>>>>>>> 093c36d (Refactor code structure and remove redundant sections for improved readability and maintainability)
}

const now = () => new Date().toISOString().slice(0, 19);

export const usePlatform = create<PlatformState>()(
  persist(
<<<<<<< HEAD
    (set, get) => ({
      plans: PLANS,
      tenants: seedTenants,
      invoices: seedInvoices,
      grants: seedGrants,
      sessions: seedSessions,
      staff: seedStaff,
      audit: seedAudit,
      health: seedHealth,
      impersonating: null,

      log: (staff, action, detail, tenantId) =>
        set((s) => ({ audit: [{ id: `pa${Date.now()}${Math.random().toString(36).slice(2, 5)}`, at: now(), staff, action, detail, tenantId }, ...s.audit] })),

      createTenant: (t, by) => {
        const n = get().tenants.length + 1;
        const baseCode = t.shortName.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || `T${n}`;
        const usedCodes = new Set(get().tenants.map((x) => x.code));
        let code = baseCode;
        let suffix = 2;
        while (usedCodes.has(code)) {
          const tail = String(suffix++);
          code = `${baseCode.slice(0, 10 - tail.length)}${tail}`;
        }
        const invitedAt = now();
        const primaryAdmin = {
          name: t.owner.name,
          email: t.owner.email,
          phone: t.owner.phone,
          role: "Owner / Admin",
          status: "invited" as const,
          lastActive: "",
          twoFactor: false,
          invitedAt,
        };
        const tenant: Tenant = {
          id: `t_${String(n).padStart(2, "0")}_${Date.now().toString(36).slice(-4)}`,
          code, name: t.name, shortName: t.shortName, gstin: t.gstin, city: t.city, state: t.state,
          companyContact: { ...t.companyContact }, address: { ...t.address }, primaryAdmin,
          inviteResendCount: 0, sandboxRequested: t.sandbox, turnoverBand: t.turnoverBand,
          template: t.template, plan: t.plan, cycle: t.cycle, status: "trial", stage: "provisioning", owner: t.owner, inviteStatus: "pending",
          onboardingManager: t.onboardingManager, onboardingFee: t.onboardingFee, signedOn: now().slice(0, 10), goLiveTarget: t.goLiveTarget,
          region: "ap-south-1", overrides: {}, usage: { users: 0, terminals: 0, whatsapp: 0, storageGb: 0, invoicesMtd: 0, productionEventsMtd: 0 },
          checklist: checklist(0),
          users: [{ ...primaryAdmin, status: "invited" }],
          health: "healthy", lastActive: "", notes: t.sandbox ? "Training sandbox requested (demo flag only)." : "",
        };
        set((s) => ({ tenants: [tenant, ...s.tenants] }));
        get().log(by, "tenant.create", `Created demo tenant ${t.name} · ${get().plans[t.plan].name} · ${TEMPLATES[t.template].label} template`, tenant.id);
        get().log(by, "tenant.invite.created", `One-time activation invite link prepared for ${t.owner.email}; delivery is simulated`, tenant.id);
        if (t.onboardingFee > 0) {
          get().addInvoice({
            tenantId: tenant.id, date: now().slice(0, 10), dueDate: now().slice(0, 10), period: "Onboarding",
            description: "Onboarding package", amount: t.onboardingFee, gst: t.onboardingFee * 0.18, status: "draft",
          });
=======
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
>>>>>>> 093c36d (Refactor code structure and remove redundant sections for improved readability and maintainability)
        }
      };
      const patchTenant = (id: string, patch: Partial<Tenant>, action: string, detail: string) =>
        mutate(
          (s) => ({ tenants: s.tenants.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
          () => api(`tenants/${encodeURIComponent(id)}`, "PATCH", { patch, action, detail }),
        );

<<<<<<< HEAD
      updatePlan: (key, patch, by) => {
        const current = get().plans[key];
        const features = patch.features ? [...new Set(patch.features)] : current.features;
        set((s) => ({
          plans: { ...s.plans, [key]: { ...s.plans[key], ...patch, features } },
        }));
        const next = get().plans[key];
        get().log(by, "plan.update", `Updated ${next.name} plan · ${next.monthly} / month · ${next.features.length} included modules`);
      },

      resendInvite: (id, by) => {
        const tenant = get().tenants.find((x) => x.id === id);
        if (!tenant || tenant.inviteStatus === "accepted") return;
        const invitedAt = now();
        set((s) => ({
          tenants: s.tenants.map((x) => x.id === id ? {
            ...x,
            inviteStatus: "pending",
            inviteResendCount: (x.inviteResendCount ?? 0) + 1,
            primaryAdmin: x.primaryAdmin ? { ...x.primaryAdmin, status: "invited", invitedAt } : x.primaryAdmin,
            users: x.users.map((u) => u.email === x.owner.email ? { ...u, status: "invited" } : u),
          } : x),
        }));
        get().log(by, "tenant.invite.resent", `Prepared activation invite link again for ${tenant.owner.email}; delivery is simulated`, id);
      },

      addStaff: (staff, by) => {
        set((s) => ({ staff: [staff, ...s.staff] }));
        get().log(by, "staff.invite", `Prepared a demo staff invitation for ${staff.name} as ${STAFF_ROLE_LABEL[staff.role]}`);
      },

      updateStaff: (id, patch, by, action, detail) => {
        set((s) => ({ staff: s.staff.map((member) => member.id === id ? { ...member, ...patch } : member) }));
        get().log(by, action, detail);
      },

      updateTenant: (id, patch, by, action, detail) => {
        set((s) => ({ tenants: s.tenants.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
        get().log(by, action, detail, id);
      },
=======
      return {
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
>>>>>>> 093c36d (Refactor code structure and remove redundant sections for improved readability and maintainability)

        load: async () => {
          const snap = await api<PlatformSnapshot>("state");
          set({ ...snap, loaded: true });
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

        updateTenant: (id, patch, _by, action, detail) => patchTenant(id, patch, action, detail).catch(() => undefined),

<<<<<<< HEAD
      remindGrant: (id, by) => {
        const grant = get().grants.find((x) => x.id === id);
        if (!grant || grant.status !== "requested") return;
        const remindedAt = now();
        set((s) => ({
          grants: s.grants.map((x) => x.id === id ? { ...x, remindedAt, reminderCount: (x.reminderCount ?? 0) + 1 } : x),
        }));
        get().log(by, "support.grant.reminder", `Logged a demo reminder for ${grant.requestedBy}; no message was sent`, grant.tenantId);
      },

      revokeGrant: (id, by) => {
        const g = get().grants.find((x) => x.id === id);
        set((s) => ({
          grants: s.grants.map((x) => (x.id === id ? { ...x, status: "revoked" } : x)),
          impersonating: s.impersonating && g && s.impersonating.tenantId === g.tenantId ? null : s.impersonating,
        }));
        if (g) get().log(by, "support.grant.revoke", `Revoked support access for ${g.requestedBy}`, g.tenantId);
      },
=======
        setStage: async (id, stage) => {
          const t = get().tenants.find((x) => x.id === id);
          if (!t) return;
          await patchTenant(id, { stage }, "tenant.stage", `Moved ${t.shortName} to ${STAGES.find((s) => s.key === stage)?.label ?? stage}`).catch(() => undefined);
        },
>>>>>>> 093c36d (Refactor code structure and remove redundant sections for improved readability and maintainability)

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
