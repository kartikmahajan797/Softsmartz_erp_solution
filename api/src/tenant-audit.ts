import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { TenantUserIdentity } from "./tenant-guard";

/*
 * The company's audit trail. Entries are written in the same transaction as the change they describe,
 * and each one is chained to the last by hash.
 */

export type AuditAction = "create" | "update" | "post" | "approve" | "reject" | "delete" | "login" | "export" | "cancel";
export interface AuditChange { field: string; before: string; after: string }
export interface AuditInput { module: string; action: AuditAction; doc?: string; summary: string; changes?: AuditChange[] }
export interface AuditRow {
  seq: number; at: string; user_name: string; role: string; module: string; action: string;
  doc: string | null; summary: string; changes: AuditChange[]; prev_hash: string; hash: string;
}

export const GENESIS = "0".repeat(64);

/** The fields are listed by hand so the hash does not depend on how the database orders JSON keys. */
export function auditHash(tenantId: string, e: Omit<AuditRow, "hash">) {
  const changes = e.changes.map((c) => [c.field, c.before, c.after]);
  return createHash("sha256")
    .update(JSON.stringify([tenantId, e.seq, e.at, e.user_name, e.role, e.module, e.action, e.doc, e.summary, changes, e.prev_hash]))
    .digest("hex");
}

export async function writeAudit(client: PoolClient, user: TenantUserIdentity, input: AuditInput) {
  // One writer per tenant at a time, so the chain never forks. Held until the transaction ends.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`tenant_audit:${user.tenantId}`]);
  const last = await client.query("SELECT seq::int AS seq, hash FROM tenant_audit WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1", [user.tenantId]);
  const entry = {
    seq: (last.rows[0]?.seq ?? 0) + 1, at: new Date().toISOString(), user_name: user.name, role: user.role,
    module: input.module, action: input.action, doc: input.doc ?? null, summary: input.summary.slice(0, 500),
    changes: (input.changes ?? []).slice(0, 40), prev_hash: (last.rows[0]?.hash as string | undefined) ?? GENESIS,
  };
  await client.query(
    `INSERT INTO tenant_audit (tenant_id, seq, at, user_id, user_name, role, ip, device, module, action, doc, summary, changes, prev_hash, hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15)`,
    [user.tenantId, entry.seq, entry.at, user.userId, entry.user_name, entry.role, user.ip ?? "", user.device ?? "", entry.module, entry.action, entry.doc,
      entry.summary, JSON.stringify(entry.changes), entry.prev_hash, auditHash(user.tenantId, entry)],
  );
}

/** Fields that are bookkeeping rather than something a person changed. */
const QUIET = new Set(["id", "activities", "timeline", "updatedAt", "updatedBy", "moves", "number", "code"]);
const show = (v: unknown) => {
  const text = v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
};

/** Top-level fields that differ between two versions of a record. */
export function diff(before: Record<string, unknown> | undefined, after: Record<string, unknown>): AuditChange[] {
  if (!before) return [];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !QUIET.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((field) => ({ field, before: show(before[field]), after: show(after[field]) }));
}

/** Walk the chain oldest first and report the first entry that does not fit. */
export function verifyAudit(tenantId: string, rows: AuditRow[]) {
  let prev = GENESIS;
  for (const [i, row] of rows.entries()) {
    if (row.seq !== i + 1 || row.prev_hash !== prev || auditHash(tenantId, row) !== row.hash) return { ok: false as const, brokenAt: row.seq, checked: i };
    prev = row.hash;
  }
  return { ok: true as const, checked: rows.length };
}

/*
 * Modules that take several locks in one transaction note their entries as they go and write them all
 * just before COMMIT, so the audit lock is always the last one taken and two requests cannot deadlock on it.
 * Keyed by the request's own identity object, so nothing carries over from a request that rolled back.
 */
const noted = new WeakMap<TenantUserIdentity, AuditInput[]>();

export function noteAudit(user: TenantUserIdentity, input: AuditInput) {
  noted.set(user, [...(noted.get(user) ?? []), input]);
}

export async function flushAudit(client: PoolClient, user: TenantUserIdentity) {
  const entries = noted.get(user) ?? [];
  noted.delete(user);
  for (const e of entries) await writeAudit(client, user, e);
}

/** Note a saved record: created, or changed with its before and after values. */
export function noteRecord(user: TenantUserIdentity, module: string, label: string, number: string, before: Record<string, unknown> | undefined, after: Record<string, unknown>, options?: { hideValues?: boolean }) {
  let changes = diff(before, after);
  if (before && !changes.length) return;
  if (options?.hideValues) changes = changes.map((c) => ({ field: c.field, before: "", after: "(changed)" }));
  const status = before && before.status !== after.status ? String(after.status) : "";
  const action: AuditAction = !before ? "create" : status === "approved" ? "approve" : status === "rejected" ? "reject" : status === "cancelled" ? "cancel" : "update";
  noteAudit(user, { module, action, doc: number, changes, summary: `${label} ${number} ${!before ? "created" : status ? `is now ${status.replace(/_/g, " ")}` : "changed"}` });
}
