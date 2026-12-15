import type { Pool, PoolClient } from "pg";

/*
 * Tenant entitlements: which modules a tenant may use. A tenant gets its plan's features,
 * then per-tenant overrides set by super admin switch single features on or off.
 * Keep the defaults in step with PLANS in web/src/lib/store/platform.ts.
 */

export type PlanKey = "starter" | "growth" | "pro";
export const PLAN_KEYS: PlanKey[] = ["starter", "growth", "pro"];

export const FEATURE_KEYS = [
  "core.erp", "gst.einvoice", "mfg.bom", "mfg.costing", "jobwork", "shopfloor.offline",
  "notify.whatsapp", "tally.export", "hr.people", "ai.import", "reports.advanced",
];

export const DEFAULT_PLANS: Record<PlanKey, { monthly: number; features: string[] }> = {
  starter: { monthly: 7900, features: ["core.erp", "gst.einvoice", "tally.export"] },
  growth: {
    monthly: 14900,
    features: ["core.erp", "gst.einvoice", "tally.export", "mfg.bom", "mfg.costing", "jobwork", "shopfloor.offline", "notify.whatsapp"],
  },
  pro: {
    monthly: 24900,
    features: ["core.erp", "gst.einvoice", "tally.export", "mfg.bom", "mfg.costing", "jobwork", "shopfloor.offline", "notify.whatsapp", "hr.people", "reports.advanced"],
  },
};

/** The plan catalogue: built-in defaults with any edits saved from the console. */
export async function loadPlans(db: Pool | PoolClient) {
  const rows = await db.query<{ key: PlanKey; monthly: number; features: string[] }>("SELECT key, monthly, features FROM platform_plans");
  const plans = Object.fromEntries(PLAN_KEYS.map((k) => [k, { key: k, ...DEFAULT_PLANS[k] }])) as Record<PlanKey, { key: PlanKey; monthly: number; features: string[] }>;
  for (const r of rows.rows) if (r.key in plans) plans[r.key] = { key: r.key, monthly: r.monthly, features: r.features };
  return plans;
}

/** Features a tenant has: its plan's features with per-tenant overrides applied. */
export async function tenantFeatures(db: Pool | PoolClient, plan: unknown, overrides: unknown) {
  const plans = await loadPlans(db);
  const base = new Set(plans[(PLAN_KEYS as unknown[]).includes(plan) ? (plan as PlanKey) : "starter"].features);
  if (overrides && typeof overrides === "object") {
    for (const [feature, on] of Object.entries(overrides as Record<string, unknown>)) {
      if (on === true) base.add(feature);
      else if (on === false) base.delete(feature);
    }
  }
  return FEATURE_KEYS.filter((f) => base.has(f));
}
