import { NAV, type NavModule } from "@/lib/nav";

/*
 * Which plan feature (set by super admin: plan + per-tenant overrides) unlocks each module and page.
 * `null` means always available to the tenant (role rules still apply).
 * "platform" is the super-admin console and is never shown inside a tenant workspace.
 */
const MODULE_FEATURE: Record<string, string | null> = {
  dashboard: null,
  sales: "core.erp",
  purchase: "core.erp",
  inventory: "core.erp",
  finance: "core.erp",
  reports: "core.erp",
  manufacturing: "mfg.bom",
  jobwork: "jobwork",
  hr: "hr.people",
  ai: "ai.import",
  approvals: null,
  admin: null,
  settings: null,
};

/** Pages inside a module that need an extra feature. */
const PAGE_FEATURE: Record<string, string> = {
  "/finance/einvoice": "gst.einvoice",
  "/finance/tally": "tally.export",
  "/reports/profitability": "mfg.costing",
  "/shopfloor": "shopfloor.offline",
  "/manufacturing/sync-exceptions": "shopfloor.offline",
  "/settings/terminals": "shopfloor.offline",
};

/** `features === null` means a demo sign-in with no tenant entitlements: no extra filtering. */
export function moduleEnabled(key: string, features: string[] | null) {
  if (features === null) return true;
  if (!(key in MODULE_FEATURE)) return false;
  const need = MODULE_FEATURE[key];
  return need === null || features.includes(need);
}

const matches = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

export function pageEnabled(path: string, features: string[] | null) {
  if (features === null) return true;
  return Object.entries(PAGE_FEATURE).every(([href, need]) => !matches(path, href) || features.includes(need));
}

/** NAV limited to the modules a role may use and the tenant has, with locked pages removed. */
export function visibleNav(roleModules: string[], features: string[] | null): NavModule[] {
  return NAV.filter((m) => roleModules.includes(m.key) && moduleEnabled(m.key, features)).map((m) =>
    m.children ? { ...m, children: m.children.filter((c) => pageEnabled(c.href, features)) } : m,
  );
}
