import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { Database } from "./database";
import { checkRelease } from "./tenant-approvals";
import { diff, writeAudit } from "./tenant-audit";
import type { TenantUserIdentity } from "./tenant-guard";

/*
 * Shared storage for tenant module records (sales, purchase, ...): one JSON document per record,
 * scoped to the tenant, with a number series per kind that the server issues.
 */

export const TABLES = { sales: "tenant_sales_records", purchase: "tenant_purchase_records", inventory: "tenant_inventory_records", finance: "tenant_finance_records" } as const;
export type Table = (typeof TABLES)[keyof typeof TABLES];

const MODULE: Record<Table, string> = { tenant_sales_records: "Sales", tenant_purchase_records: "Purchase", tenant_inventory_records: "Inventory", tenant_finance_records: "Finance" };

export interface KindSpec {
  /** Field the issued number is written to ("number", or "code" for masters). */
  numberField: "number" | "code";
  /** Number series for a record dated `date`. */
  series: (date: string) => { prefix: string; width: number };
  /** Check the record's shape; returns the date that drives numbering. */
  validate: (r: Record<string, unknown>) => string;
  /** Other records this one points at, as [kind, id]; each must exist in the same tenant. */
  refs?: (r: Record<string, unknown>) => [string, unknown][];
  /** Fields the server sets regardless of what the client sent. */
  fixed?: (r: Record<string, unknown>) => Record<string, unknown>;
  /** The number is chosen by the user (e.g. an item code) rather than issued from a series. */
  numberFrom?: (r: Record<string, unknown>, id: string) => string;
  /** Once saved, the record can never be replaced (ledger entries). */
  appendOnly?: boolean;
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isStr = (v: unknown, max = 300) => typeof v === "string" && v.length <= max;
export const isReq = (v: unknown, max = 300) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
export const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
export const isNonNeg = (v: unknown) => isNum(v) && (v as number) >= 0;
export const isDate = (v: unknown) => typeof v === "string" && DATE_RE.test(v);
export const today = () => new Date().toISOString().slice(0, 10);
export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const MAX_BYTES = 200_000;

/** Indian financial year label for a date, e.g. "26-27". */
export function fy(date: string) {
  const [y, m] = date.split("-").map(Number);
  const start = (m >= 4 ? y : y - 1) % 100;
  return `${String(start).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** Party master (customer or vendor) checks shared by both modules. */
export function validateParty(r: Record<string, unknown>, label: string) {
  if (!isReq(r.name, 200)) throw new BadRequestException(`${label} name is required`);
  if (!isStr(r.gstin, 15) || (r.gstin !== "" && !GSTIN_RE.test(r.gstin as string))) throw new BadRequestException("Invalid GSTIN");
  if (!isReq(r.stateCode, 2) || !isReq(r.state, 60)) throw new BadRequestException("State is required");
  if (!isStr(r.city, 80) || !isStr(r.contact, 120) || !isStr(r.phone, 30)) throw new BadRequestException("Invalid contact details");
  if (!isNonNeg(r.paymentTermsDays) || (r.creditLimit !== undefined && r.creditLimit !== null && !isNonNeg(r.creditLimit))) throw new BadRequestException("Invalid credit terms");
  if ((r.address !== undefined && !isStr(r.address, 200)) || (r.email !== undefined && !isStr(r.email, 200))) throw new BadRequestException("Invalid address or email");
  if (r.pincode !== undefined && r.pincode !== "" && !/^[1-9]\d{5}$/.test(String(r.pincode))) throw new BadRequestException("PIN code must be 6 digits");
  return today();
}

export async function listRecords(database: Database, table: Table, tenantId: string) {
  const rows = await database.pool.query(`SELECT kind, payload FROM ${table} WHERE tenant_id = $1 ORDER BY created_at DESC`, [tenantId]);
  return (kind: string) => rows.rows.filter((r) => r.kind === kind).map((r) => r.payload);
}

/** Write checks common to every module: role, workspace state, id and size. */
export function checkWrite(user: TenantUserIdentity, writeRoles: string[], id: string, record: unknown) {
  if (!writeRoles.includes(user.role)) throw new ForbiddenException("Your role cannot change these records");
  if (["suspended", "offboarding"].includes(user.tenantStatus)) throw new ForbiddenException("This workspace is read-only");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new BadRequestException("Invalid id");
  if (typeof record !== "object" || record === null || Array.isArray(record)) throw new BadRequestException("record must be an object");
  if (JSON.stringify(record).length > MAX_BYTES) throw new BadRequestException("Record is too large");
  return record as Record<string, unknown>;
}

/** Create or replace one record. New records get the next number in their series; numbers never change afterwards. */
export async function saveRecord(database: Database, table: Table, user: TenantUserIdentity, kinds: Record<string, KindSpec>, kind: string, id: string, r: Record<string, unknown>) {
  const spec = kinds[kind];
  if (!spec) throw new NotFoundException();
  const date = spec.validate(r);

  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    // One writer per tenant series at a time, so numbers never collide.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${table}:${user.tenantId}:${kind}`]);
    for (const [refKind, refId] of spec.refs?.(r) ?? []) {
      if (typeof refId !== "string" || !refId) throw new BadRequestException(`Missing ${refKind}`);
      const found = await client.query(`SELECT 1 FROM ${table} WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [user.tenantId, refKind, refId]);
      if (!found.rowCount) throw new BadRequestException(`${refKind[0].toUpperCase()}${refKind.slice(1)} not found`);
    }
    if (spec.appendOnly) {
      const exists = await client.query(`SELECT 1 FROM ${table} WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [user.tenantId, kind, id]);
      if (exists.rowCount) throw new ConflictException("This entry is already posted and cannot be changed");
    }
    const old = await client.query(`SELECT payload, created_by FROM ${table} WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [user.tenantId, kind, id]);
    const before = old.rows[0]?.payload as Record<string, unknown> | undefined;
    await checkRelease(client, user, table, kind, id, before, r, old.rowCount ? old.rows[0].created_by : user.userId);
    const number = spec.numberFrom ? spec.numberFrom(r, id) : await issueNumber(client, table, user.tenantId, kind, id, spec.series(date));
    const payload = { ...r, ...(spec.fixed?.(r) ?? {}), id, [spec.numberField]: number };
    await client.query(
      `INSERT INTO ${table} (tenant_id, kind, id, number, payload, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (tenant_id, kind, id) DO UPDATE SET number = EXCLUDED.number, payload = EXCLUDED.payload, updated_at = now()`,
      [user.tenantId, kind, id, number, JSON.stringify(payload), user.userId],
    );
    const changes = diff(before, payload);
    // Stock movements are their own ledger; auditing each one would only repeat it.
    if (kind !== "movement" && (!before || changes.length)) {
      const status = changes.find((c) => c.field === "status")?.after;
      const action = !before ? "create" : status === "posted" ? "post" : status === "approved" || (before.status === "pending_approval" && status === "confirmed") ? "approve" : status === "rejected" ? "reject" : status === "cancelled" ? "cancel" : "update";
      await writeAudit(client, user, {
        module: MODULE[table], action, doc: number, changes,
        summary: `${kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())} ${number} ${!before ? "created" : status ? `is now ${status.replace(/_/g, " ")}` : "changed"}`,
      });
    }
    await client.query("COMMIT");
    return payload;
  } catch (error) {
    await client.query("ROLLBACK");
    // A user-chosen number (item code) that another record already uses.
    if ((error as { code?: string }).code === "23505" && spec.numberFrom) throw new ConflictException(`${String(spec.numberField === "code" ? "Code" : "Number")} already exists`);
    throw error;
  } finally {
    client.release();
  }
}

export async function issueNumber(client: PoolClient, table: Table, tenantId: string, kind: string, id: string, { prefix, width }: { prefix: string; width: number }) {
  const existing = await client.query(`SELECT number FROM ${table} WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [tenantId, kind, id]);
  if (existing.rowCount) return existing.rows[0].number as string;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const last = await client.query(
    `SELECT COALESCE(MAX(substring(number from $3)::int), 0) AS n FROM ${table}
     WHERE tenant_id = $1 AND kind = $2 AND number LIKE $4`,
    [tenantId, kind, `^${escaped}(\\d+)$`, `${prefix}%`],
  );
  return `${prefix}${String(Number(last.rows[0].n) + 1).padStart(width, "0")}`;
}
