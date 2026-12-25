import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type Json = Record<string, any>;
export type AiKind = "agent" | "call" | "enquiry" | "campaign" | "automation" | "task" | "settings";
type Db = Pool | PoolClient;

export const newId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
/** Indian local date and time, the form every timestamp in the app uses. */
export const nowIst = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 19);
export const todayIst = () => nowIst().slice(0, 10);
export const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export async function getAi(db: Db, tenantId: string, kind: AiKind, id: string, lock = false): Promise<Json | undefined> {
  const r = await db.query(`SELECT payload FROM tenant_ai_records WHERE tenant_id = $1 AND kind = $2 AND id = $3${lock ? " FOR UPDATE" : ""}`, [tenantId, kind, id]);
  return r.rows[0]?.payload;
}
export async function putAi(db: Db, tenantId: string, kind: AiKind, payload: Json) {
  await db.query(
    `INSERT INTO tenant_ai_records (tenant_id, kind, id, payload) VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (tenant_id, kind, id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
    [tenantId, kind, payload.id, JSON.stringify(payload)]);
  return payload;
}
export async function listAi(db: Db, tenantId: string, kind: AiKind, limit = 500): Promise<Json[]> {
  const r = await db.query("SELECT payload FROM tenant_ai_records WHERE tenant_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT $3", [tenantId, kind, limit]);
  return r.rows.map((x) => x.payload);
}

export const DEFAULT_SETTINGS: Json = {
  id: "settings", numbers: [], callingWindow: { from: "10:00", to: "19:00" }, callingDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], respectDnd: true, recordCalls: false, announceAi: true,
  maskPhoneNumbers: false, retentionDays: 90, maxConcurrentCalls: 1, monthlyMinutes: 500, minutesUsed: 0, monthlyBudget: 0, spent: 0, escalationPhone: "", escalationName: "", defaultLanguage: "hinglish",
  whatsappFallback: false, humanApprovalAbove: 0,
};
export const settingsOf = async (db: Db, tenantId: string): Promise<Json> => ({ ...DEFAULT_SETTINGS, ...(await getAi(db, tenantId, "settings", "settings")) });

/** Run `fn` in a transaction holding this tenant's AI lock, so two workers never act on the same thing twice. */
export async function withAiLock<R>(pool: Pool, tenantId: string, fn: (client: PoolClient) => Promise<R>): Promise<R> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`tenant_ai:${tenantId}`]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
