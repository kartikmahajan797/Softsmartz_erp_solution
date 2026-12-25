import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Put, Req } from "@nestjs/common";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { hidesCost, maskWorkCentre } from "./tenant-costs";
import { flushAudit, noteRecord } from "./tenant-audit";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { requireFeature, requireTenantUser, type TenantUserIdentity } from "./tenant-guard";
import { checkWrite, isDate, isNonNeg, isNum, isReq, isStr } from "./tenant-records";

type RecordKind = "bom" | "plan" | "work_order" | "job_card" | "scrap" | "work_centre" | "exception";
type JsonRecord = Record<string, unknown> & { id: string; number: string };
const KINDS: RecordKind[] = ["bom", "plan", "work_order", "job_card", "scrap", "work_centre", "exception"];
const WRITE_ROLES = ["owner", "manager", "production", "store"];
const MFG_TABLE = "tenant_manufacturing_records";
const INV_TABLE = "tenant_inventory_records";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const stableValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
};
const sameRecordContent = (a: Record<string, unknown>, b: Record<string, unknown>, excluded: string[] = []) => {
  const omit = (record: Record<string, unknown>) => Object.fromEntries(
    Object.entries(record).filter(([key]) => !excluded.includes(key)),
  );
  return JSON.stringify(stableValue(omit(a))) === JSON.stringify(stableValue(omit(b)));
};
const isArrayOf = (value: unknown, test: (item: Record<string, unknown>) => boolean, max = 500) =>
  Array.isArray(value) && value.length <= max && value.every((item) => isRecord(item) && test(item));
const datePrefix = (date: string) => {
  const [year, month] = date.split("-").map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${String(start).slice(-2)}-${String(start + 1).slice(-2)}`;
};

function validateRecord(kind: RecordKind, record: Record<string, unknown>) {
  if (!isReq(record.id, 64)) throw new BadRequestException("Record id is required");
  if (kind === "bom") {
    if (!isReq(record.itemId, 64) || !isReq(record.code, 40) || !isNum(record.version) || !["draft", "active", "obsolete"].includes(String(record.status)) ||
        !isDate(record.effectiveFrom) || !isArrayOf(record.lines, (line) => isReq(line.id, 64) && isReq(line.itemId, 64) && isNum(line.qty) && (line.qty as number) > 0 && isNonNeg(line.scrapPct) && ["manual", "backflush"].includes(String(line.issueMethod)), 300) ||
        !isArrayOf(record.routing, (op) => isNum(op.seq) && isReq(op.name, 120) && isReq(op.wcId, 64) && isNonNeg(op.setupMin) && isNonNeg(op.runMin), 100) ||
        !isArrayOf(record.outputs, (output) => isReq(output.id, 64) && isReq(output.name, 120) && isNum(output.qty) && (output.qty as number) > 0 && typeof output.isMain === "boolean" && isNonNeg(output.costSharePct), 100)) {
      throw new BadRequestException("Invalid BOM or routing");
    }
    return;
  }
  if (kind === "plan") {
    if (!isReq(record.number, 80) || !isDate(record.date) || !["draft", "confirmed", "completed"].includes(String(record.status)) ||
        !isArrayOf(record.lines, (line) => isReq(line.id, 64) && isReq(line.itemId, 64) && isNonNeg(line.qty) && (line.qty as number) > 0 && isDate(line.due), 500) ||
        !Array.isArray(record.workOrders) || !isRecord(record.requisitions) || !Array.isArray(record.activities)) throw new BadRequestException("Invalid production plan");
    return;
  }
  if (kind === "work_order") {
    if (!isReq(record.number, 80) || !isReq(record.itemId, 64) || !isReq(record.bomId, 64) || !isNum(record.qty) || (record.qty as number) <= 0 ||
        !["draft", "released", "in_progress", "completed", "closed", "cancelled"].includes(String(record.status)) ||
        !isDate(record.plannedStart) || !isDate(record.plannedEnd) || !isReq(record.warehouse, 40) ||
        !isNonNeg(record.produced) || !isNonNeg(record.rejected) || !isRecord(record.issued) || !Array.isArray(record.moves) || !Array.isArray(record.activities)) {
      throw new BadRequestException("Invalid work order");
    }
    return;
  }
  if (kind === "job_card") {
    if (!isReq(record.number, 80) || !isReq(record.woId, 64) || !isNum(record.seq) || !isReq(record.wcId, 64) ||
        !["open", "running", "paused", "completed"].includes(String(record.status)) ||
        !isNonNeg(record.qtyPlanned) || !isNonNeg(record.good) || !isNonNeg(record.reject)) throw new BadRequestException("Invalid job card");
    return;
  }
  if (kind === "work_centre") {
    if (!isReq(record.code, 40) || !isReq(record.name, 120) || !isReq(record.nameHi, 120) || !isReq(record.type, 80) ||
        !isNonNeg(record.labourRate) || !isNonNeg(record.overheadRate) || !isNonNeg(record.utilisationToday) ||
        !["running", "idle", "down"].includes(String(record.status))) throw new BadRequestException("Invalid work centre");
    return;
  }
  if (kind === "scrap") {
    if (!isReq(record.number, 80) || !isDate(record.date) || !["scrap", "rework"].includes(String(record.type)) || !isReq(record.woId, 64) ||
        !isReq(record.itemId, 64) || !isNum(record.qty) || (record.qty as number) <= 0 || !isReq(record.reason, 80)) throw new BadRequestException("Invalid scrap or rework entry");
    return;
  }
  if (!isReq(record.number, 80) || !isReq(record.eventId, 64) || !isReq(record.jcNumber, 64) || !isStr(record.detail, 1000) ||
      !["exception", "applied", "voided"].includes(String(record.status))) throw new BadRequestException("Invalid sync exception");
}

async function getKind(client: PoolClient, tenantId: string, kind: RecordKind, id: string, lock = false): Promise<JsonRecord | undefined> {
  const result = await client.query(
    `SELECT payload FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = $2 AND id = $3${lock ? " FOR UPDATE" : ""}`,
    [tenantId, kind, id],
  );
  return result.rows[0]?.payload as JsonRecord | undefined;
}

async function putRecord(client: PoolClient, user: TenantUserIdentity, kind: RecordKind, record: JsonRecord) {
  const old = await client.query(`SELECT payload FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [user.tenantId, kind, record.id]);
  noteRecord(user, "Manufacturing", kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), record.number, old.rows[0]?.payload, record as Record<string, unknown>);
  await client.query(
    `INSERT INTO ${MFG_TABLE} (tenant_id, kind, id, number, payload, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (tenant_id, kind, id)
     DO UPDATE SET number = EXCLUDED.number, payload = EXCLUDED.payload, updated_at = now()`,
    [user.tenantId, kind, record.id, record.number, JSON.stringify(record), user.userId],
  );
}

async function loadState(database: Database, tenantId: string) {
  const result = await database.pool.query(
    `SELECT kind, payload FROM ${MFG_TABLE} WHERE tenant_id = $1 ORDER BY created_at DESC`,
    [tenantId],
  );
  const of = (kind: RecordKind) => result.rows.filter((row) => row.kind === kind).map((row) => row.payload);
  return {
    boms: of("bom"), plans: of("plan"), wos: of("work_order"), jcs: of("job_card"),
    scrap: of("scrap"), wcs: of("work_centre"), exceptions: of("exception"),
  };
}

async function nextNumber(client: PoolClient, tenantId: string, kind: RecordKind, prefix: string, width: number) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${MFG_TABLE}:${tenantId}:${kind}`]);
  const result = await client.query(
    `SELECT COALESCE(MAX(substring(number from $3)::int), 0) AS n
     FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = $2 AND number ~ $4`,
    [tenantId, kind, `^${prefix}(\\d+)$`, `^${prefix}\\d+$`],
  );
  return `${prefix}${String(Number(result.rows[0].n) + 1).padStart(width, "0")}`;
}

async function inventoryItems(client: PoolClient, tenantId: string) {
  const result = await client.query(`SELECT payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'item'`, [tenantId]);
  return result.rows.map((row) => row.payload as Record<string, unknown>);
}

async function requireItem(client: PoolClient, tenantId: string, itemId: string) {
  const result = await client.query(`SELECT payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'item' AND id = $2`, [tenantId, itemId]);
  if (!result.rowCount) throw new BadRequestException("Item not found in this tenant's inventory");
  return result.rows[0].payload as Record<string, unknown>;
}

async function warehouse(client: PoolClient, tenantId: string, reference: string) {
  const result = await client.query(`SELECT id, payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'warehouse'`, [tenantId]);
  const found = result.rows.find((row) => row.id === reference || (row.payload as Record<string, unknown>).code === reference);
  if (!found) throw new BadRequestException(`Warehouse ${reference} not found`);
  return { id: String(found.id), record: found.payload as Record<string, unknown> };
}

async function defaultWarehouse(client: PoolClient, tenantId: string, use: string, fallbackType: string) {
  const result = await client.query(`SELECT id, payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'warehouse'`, [tenantId]);
  const found = result.rows.find((row) => {
    const record = row.payload as Record<string, unknown>;
    return record.active !== false && record.defaultFor === use;
  }) ?? result.rows.find((row) => {
    const record = row.payload as Record<string, unknown>;
    return record.active !== false && record.type === fallbackType;
  });
  if (!found) throw new BadRequestException(`No active ${fallbackType} warehouse is configured`);
  return { id: String(found.id), record: found.payload as Record<string, unknown> };
}

async function currentLots(client: PoolClient, tenantId: string, itemId: string, warehouseId: string) {
  const result = await client.query(`SELECT payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'movement'`, [tenantId]);
  const lots = new Map<string, { qty: number; unitCost: number; receivedOn: string }>();
  for (const row of result.rows) {
    const movement = row.payload as Record<string, unknown>;
    if (movement.itemId !== itemId || movement.warehouseId !== warehouseId) continue;
    const batch = String(movement.batch);
    const lot = lots.get(batch) ?? { qty: 0, unitCost: Number(movement.unitCost) || 0, receivedOn: String(movement.at).slice(0, 10) };
    lot.qty += Number(movement.qty);
    if (Number(movement.qty) > 0) lot.unitCost = Number(movement.unitCost) || lot.unitCost;
    lots.set(batch, lot);
  }
  return [...lots.entries()]
    .filter(([, lot]) => lot.qty > 0)
    .sort((a, b) => a[1].receivedOn.localeCompare(b[1].receivedOn) || a[0].localeCompare(b[0]));
}

async function postStockOut(
  client: PoolClient, tenantId: string, userId: string, by: string, itemId: string, warehouseId: string,
  qty: number, type: "issue" | "backflush", doc: string, at: string,
) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${INV_TABLE}:${tenantId}:${itemId}:${warehouseId}`]);
  const lots = await currentLots(client, tenantId, itemId, warehouseId);
  const available = lots.reduce((sum, [, lot]) => sum + lot.qty, 0);
  if (available + 1e-9 < qty) throw new BadRequestException(`Insufficient stock for item ${itemId} in the selected warehouse`);
  let remaining = qty;
  const posted: Record<string, unknown>[] = [];
  for (const [batch, lot] of lots) {
    if (remaining <= 1e-9) break;
    const take = Math.min(remaining, lot.qty);
    remaining -= take;
    const id = `mv_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const movement = { id, at, itemId, warehouseId, batch, type, qty: -take, unitCost: lot.unitCost, doc, by };
    await client.query(
      `INSERT INTO ${INV_TABLE} (tenant_id, kind, id, number, payload, created_by)
       VALUES ($1, 'movement', $2, $2, $3::jsonb, $4)`,
      [tenantId, id, JSON.stringify(movement), userId],
    );
    posted.push({ id, at, type, itemId, qty: take, warehouse: warehouseId });
  }
  return posted;
}

async function postStockIn(
  client: PoolClient, tenantId: string, userId: string, by: string, itemId: string, warehouseId: string,
  qty: number, type: "fg_receipt" | "scrap", doc: string, at: string,
) {
  if (qty <= 0) return [];
  const item = await requireItem(client, tenantId, itemId);
  const id = `mv_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const movement = { id, at, itemId, warehouseId, batch: `WO-${doc}`, type, qty, unitCost: Number(item.standardCost) || 0, doc, by };
  await client.query(
    `INSERT INTO ${INV_TABLE} (tenant_id, kind, id, number, payload, created_by)
     VALUES ($1, 'movement', $2, $2, $3::jsonb, $4)`,
    [tenantId, id, JSON.stringify(movement), userId],
  );
  return [{ id, at, type, itemId, qty, warehouse: warehouseId }];
}

@Controller("v1/tenant/manufacturing")
export class TenantManufacturingController {
  constructor(private readonly database: Database) {}

  @Get()
  async state(@Req() request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const state = await loadState(this.database, user.tenantId);
    return hidesCost(user.role) ? { ...state, wcs: state.wcs.map(maskWorkCentre) } : state;
  }

  @Put(":kind/:id")
  async save(@Req() request: RequestWithCookies, @Param("kind") kindValue: string, @Param("id") id: string, @Body() body: { record?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    if (!KINDS.includes(kindValue as RecordKind)) throw new NotFoundException();
    const kind = kindValue as RecordKind;
    const record = checkWrite(user, WRITE_ROLES, id, body?.record);
    validateRecord(kind, record);
    if (record.id !== id) throw new BadRequestException("Record id does not match URL");

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      if (kind === "bom") {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${MFG_TABLE}:${user.tenantId}:bom-item:${record.itemId}`]);
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${MFG_TABLE}:${user.tenantId}:${kind}:${id}`]);
      const current = await getKind(client, user.tenantId, kind, id, true);
      if (kind === "work_centre" && hidesCost(user.role)) Object.assign(record, { labourRate: current?.labourRate ?? 0, overheadRate: current?.overheadRate ?? 0 });
      if (kind === "bom") {
        if (current && (current.itemId !== record.itemId || current.code !== record.code || current.version !== record.version)) {
          throw new ConflictException("BOM product, code, and version are immutable; create a new version to change them");
        }
        await requireItem(client, user.tenantId, String(record.itemId));
        const lines = record.lines as Record<string, unknown>[];
        for (const line of lines) await requireItem(client, user.tenantId, String(line.itemId));
        const routing = record.routing as Record<string, unknown>[];
        const workCentreIds = [...new Set(routing.map((op) => String(op.wcId)).filter((wcId) => wcId !== "jw"))];
        if (workCentreIds.length) {
          const foundWorkCentres = await client.query(
            `SELECT id FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'work_centre' AND id = ANY($2::text[])`,
            [user.tenantId, workCentreIds],
          );
          if (foundWorkCentres.rowCount !== workCentreIds.length) throw new BadRequestException("Routing references a work centre not found in this tenant");
        }
        if ((record.outputs as Record<string, unknown>[]).filter((output) => output.isMain === true).length !== 1) {
          throw new BadRequestException("A BOM must have exactly one main output");
        }
        if (record.status === "active") {
          if (!lines.length || !routing.length) {
            throw new BadRequestException("An active BOM needs components, a routing operation, and a main output");
          }
          if (current?.status === "obsolete") throw new ConflictException("An obsolete BOM cannot be reactivated; create a new version");
          const currentWos = await client.query(
            `SELECT payload FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'work_order'`,
            [user.tenantId],
          );
          const pinned = currentWos.rows.some((row) => {
            const wo = row.payload as Record<string, unknown>;
            return wo.bomId === id && !["draft", "cancelled"].includes(String(wo.status));
          });
          if (current && current.status !== "active" && pinned) throw new ConflictException("A BOM pinned to a released work order cannot be reactivated");
          if (current?.status === "active" && !sameRecordContent(current, record, ["status", "number"])) {
            throw new ConflictException("Active BOMs are immutable; create a new version to edit it");
          }
          await client.query(
            `UPDATE ${MFG_TABLE} SET payload = jsonb_set(payload, '{status}', '"obsolete"'::jsonb), updated_at = now()
             WHERE tenant_id = $1 AND kind = 'bom' AND id <> $2 AND payload->>'itemId' = $3 AND payload->>'status' = 'active'`,
            [user.tenantId, id, record.itemId],
          );
        } else if (current && (
          current.status === "draft" && !["draft", "active"].includes(String(record.status)) ||
          current.status === "obsolete" && record.status !== "obsolete" ||
          current.status === "active" && record.status !== "obsolete" ||
          current.status !== "draft" && !sameRecordContent(current, record, ["status", "number"])
        )) {
          throw new ConflictException("Only draft BOMs can be edited; active versions can only be obsoleted");
        }
      } else if (kind === "plan") {
        const lines = record.lines as Record<string, unknown>[];
        if (!current && record.status !== "draft") throw new ConflictException("New production plans must start as drafts");
        if (lines.some((line) => !isReq(line.soId, 64) || !isReq(line.soNumber, 40))) throw new BadRequestException("Plan lines must reference a sales order");
        const demandChanged = !current || JSON.stringify(current.lines) !== JSON.stringify(lines);
        if (demandChanged) {
          const orderIds = [...new Set(lines.map((line) => String(line.soId)))].sort();
          for (const orderId of orderIds) {
            await client.query(
              "SELECT pg_advisory_xact_lock(hashtext($1))",
              [`tenant-sales:${user.tenantId}:manufacturing-demand:${orderId}`],
            );
          }
          const orderPayloads = new Map<string, Record<string, unknown>>();
          for (const orderId of orderIds) {
            const found = await client.query(
              `SELECT payload FROM tenant_sales_records WHERE tenant_id = $1 AND kind = 'order' AND id = $2`,
              [user.tenantId, orderId],
            );
            if (!found.rowCount) throw new BadRequestException("Sales order not found in this tenant");
            orderPayloads.set(orderId, found.rows[0].payload as Record<string, unknown>);
          }
          const existingPlans = await client.query(
            `SELECT payload FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'plan' AND id <> $2`,
            [user.tenantId, id],
          );
          const allocated = new Map<string, number>();
          existingPlans.rows.forEach((row) => {
            const otherPlan = row.payload as Record<string, unknown>;
            (otherPlan.lines as Record<string, unknown>[]).forEach((line) => {
              const key = `${line.soId}|${line.itemId}`;
              allocated.set(key, (allocated.get(key) ?? 0) + Number(line.qty));
            });
          });
          for (const line of lines) {
            const order = orderPayloads.get(String(line.soId))!;
            const salesLines = Array.isArray(order.lines)
              ? (order.lines as Record<string, unknown>[]).filter((candidate) => candidate.itemId === line.itemId)
              : [];
            const ordered = salesLines.reduce((sum, candidate) => sum + (isNonNeg(candidate.qty) ? Number(candidate.qty) : 0), 0);
            const delivered = salesLines.reduce((sum, candidate) => sum + (isNonNeg(candidate.delivered) ? Number(candidate.delivered) : 0), 0);
            const key = `${line.soId}|${line.itemId}`;
            const alreadyPlanned = allocated.get(key) ?? 0;
            if (!salesLines.length || order.number !== line.soNumber || !["confirmed", "partially_delivered"].includes(String(order.status)) ||
                alreadyPlanned + Number(line.qty) > Math.max(0, ordered - delivered)) {
              throw new BadRequestException("Plan demand must match an undelivered line on a confirmed sales order");
            }
            allocated.set(key, alreadyPlanned + Number(line.qty));
            await requireItem(client, user.tenantId, String(line.itemId));
          }
        }
        if (current && ["number", "createdBy", "date"].some((field) => JSON.stringify(current[field]) !== JSON.stringify(record[field]))) {
          throw new ConflictException("Plan number, creator, and date are immutable");
        }
        if (current && JSON.stringify(current.workOrders) !== JSON.stringify(record.workOrders)) {
          throw new ConflictException("Work orders can only be added through the plan workflow");
        }
        if (current && current.status !== "draft" && JSON.stringify(current.lines) !== JSON.stringify(record.lines)) {
          throw new ConflictException("Confirmed plan demand is immutable");
        }
        if (current && record.status !== current.status && record.status !== "completed") throw new ConflictException("Plan status must be changed through its workflow");
        if (record.status === "completed") {
          const orders = await client.query(
            `SELECT payload FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'work_order'`,
            [user.tenantId],
          );
          const referenced = orders.rows.filter((row) => (record.workOrders as unknown[]).includes((row.payload as Record<string, unknown>).number));
          if (!referenced.length || referenced.some((row) => !["completed", "closed"].includes(String((row.payload as Record<string, unknown>).status)))) {
            throw new ConflictException("All work orders must be completed before the plan can be completed");
          }
        }
      } else if (kind === "work_order") {
        if (!current) throw new ConflictException("Work orders must be created from a production plan");
        await requireItem(client, user.tenantId, String(record.itemId));
        const bom = await getKind(client, user.tenantId, "bom", String(record.bomId));
        if (!bom || bom.itemId !== record.itemId) throw new BadRequestException("Work order BOM does not match its product");
        if (current && current.status !== record.status) {
          const allowed =           current.status === "released" && record.status === "in_progress" ||
          current.status === "in_progress" && record.status === "completed" ||
            ["draft", "released"].includes(String(current.status)) && record.status === "cancelled" ||
            current.status === "completed" && record.status === "closed";
          if (!allowed) throw new ConflictException(`Invalid work order transition: ${current.status} → ${String(record.status)}`);
          if (record.status === "completed" && Number(record.produced) + Number(record.rejected) < Number(current.qty)) {
            throw new ConflictException("A work order can only be completed after its full quantity is reported");
          }
        }
        if (current) {
          const protectedFields = ["itemId", "qty", "bomId", "planId", "issued", "produced", "rejected", "moves", "number"];
          if (protectedFields.some((field) => JSON.stringify(current[field]) !== JSON.stringify(record[field]))) {
            throw new ConflictException("Work-order quantities, BOM, and stock postings can only change through manufacturing actions");
          }
        }
      } else if (kind === "job_card") {
        const currentCard = current;
        if (!currentCard) throw new NotFoundException("Job card not found");
        const allowed = currentCard.status === record.status ||
          currentCard.status === "open" && record.status === "running" ||
          currentCard.status === "running" && ["paused", "completed"].includes(String(record.status)) ||
          currentCard.status === "paused" && ["running", "completed"].includes(String(record.status));
        if (!allowed) throw new ConflictException(`Invalid job-card transition: ${String(currentCard.status)} → ${String(record.status)}`);
        const protectedFields = ["woId", "seq", "wcId", "qtyPlanned", "good", "reject", "number"];
        if (protectedFields.some((field) => JSON.stringify(currentCard[field]) !== JSON.stringify(record[field]))) {
          throw new ConflictException("Job-card quantities and routing can only change through manufacturing actions");
        }
      } else if (kind === "scrap") {
        if (!await getKind(client, user.tenantId, "work_order", String(record.woId))) throw new BadRequestException("Work order not found");
      } else if (kind === "work_centre") {
        if (!current && record.status !== "idle") throw new ConflictException("New work centres must start idle");
        if (current && current.code !== record.code) throw new ConflictException("Work-centre code is immutable");
        const workCentres = await client.query(`SELECT id FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'work_centre' AND id <> $2 AND number = $3`, [user.tenantId, id, record.code]);
        if (workCentres.rowCount) throw new ConflictException("Work centre code already exists");
      } else if (kind === "exception") {
        const currentException = current;
        if (!currentException) throw new NotFoundException("Sync exception not found");
        if (currentException.status !== "exception" || !["applied", "voided"].includes(String(record.status))) throw new ConflictException("Only unresolved exceptions can be resolved");
      }

      const number = kind === "bom" ? `${String(record.code)}-v${String(record.version)}` :
        kind === "work_centre" ? String(record.code) :
        kind === "exception" ? String(record.eventId) : String(record.number);
      const payload = { ...record, id, number } as JsonRecord;
      if (!current && ["plan", "work_order", "scrap"].includes(kind)) {
        const date = isDate(record.date) ? String(record.date) : new Date().toISOString().slice(0, 10);
        const prefix = kind === "plan" ? `PP-${datePrefix(date)}-` : kind === "work_order" ? `WO-${date.slice(0, 4)}-` : `SCR-${date.slice(0, 4)}-`;
        payload.number = await nextNumber(client, user.tenantId, kind, prefix, kind === "scrap" ? 4 : 5);
      }
      await putRecord(client, user, kind, payload);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return payload;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("plans/:id/create-work-orders")
  async createWorkOrders(@Req() request: RequestWithCookies, @Param("id") planId: string, @Body() body: { workOrders?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    checkWrite(user, WRITE_ROLES, planId, {});
    if (!Array.isArray(body?.workOrders) || body.workOrders.length > 200 || !body.workOrders.every(isRecord)) throw new BadRequestException("Invalid work orders");
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${MFG_TABLE}:${user.tenantId}:plan:${planId}`]);
      const plan = await getKind(client, user.tenantId, "plan", planId, true);
      if (!plan) throw new NotFoundException("Production plan not found");
      if (plan.status !== "draft") throw new ConflictException("Only draft plans can create work orders");
      const demand = plan.lines as Record<string, unknown>[];
      const orderIds = [...new Set(demand.map((line) => String(line.soId)))].sort();
      const salesOrders = new Map<string, Record<string, unknown>>();
      for (const orderId of orderIds) {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext($1))",
          [`tenant-sales:${user.tenantId}:manufacturing-demand:${orderId}`],
        );
        const orderResult = await client.query(
          `SELECT payload FROM tenant_sales_records WHERE tenant_id = $1 AND kind = 'order' AND id = $2`,
          [user.tenantId, orderId],
        );
        if (!orderResult.rowCount) throw new BadRequestException("Sales order not found in this tenant");
        salesOrders.set(orderId, orderResult.rows[0].payload as Record<string, unknown>);
      }
      const demandByOrderItem = new Map<string, number>();
      demand.forEach((line) => {
        const key = `${line.soId}|${line.itemId}`;
        demandByOrderItem.set(key, (demandByOrderItem.get(key) ?? 0) + Number(line.qty));
      });
      for (const line of demand) {
        const order = salesOrders.get(String(line.soId))!;
        const salesLines = Array.isArray(order.lines)
          ? (order.lines as Record<string, unknown>[]).filter((candidate) => candidate.itemId === line.itemId)
          : [];
        const ordered = salesLines.reduce((sum, candidate) => sum + (isNonNeg(candidate.qty) ? Number(candidate.qty) : 0), 0);
        const delivered = salesLines.reduce((sum, candidate) => sum + (isNonNeg(candidate.delivered) ? Number(candidate.delivered) : 0), 0);
        if (order.number !== line.soNumber || !["confirmed", "partially_delivered"].includes(String(order.status)) ||
            (demandByOrderItem.get(`${line.soId}|${line.itemId}`) ?? 0) > Math.max(0, ordered - delivered)) {
          throw new ConflictException("Sales order demand changed after this plan was created");
        }
      }
      const bomResult = await client.query(
        `SELECT payload FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'bom' AND payload->>'status' = 'active'`,
        [user.tenantId],
      );
      const activeBoms = new Map<string, Record<string, unknown>>();
      bomResult.rows.forEach((row) => {
        const bom = row.payload as Record<string, unknown>;
        activeBoms.set(String(bom.itemId), bom);
      });
      const requiredByItem = new Map<string, number>();
      const expand = (itemId: string, qty: number, ancestry: Set<string>, depth = 0) => {
        const bom = activeBoms.get(itemId);
        if (!bom) return;
        if (depth > 12 || ancestry.has(itemId)) throw new BadRequestException("BOM structure contains a cycle or is too deep");
        requiredByItem.set(itemId, (requiredByItem.get(itemId) ?? 0) + qty);
        const nextAncestry = new Set(ancestry).add(itemId);
        for (const line of bom.lines as Record<string, unknown>[]) {
          expand(String(line.itemId), qty * Number(line.qty) * (1 + Number(line.scrapPct) / 100), nextAncestry, depth + 1);
        }
      };
      for (const line of plan.lines as Record<string, unknown>[]) expand(String(line.itemId), Number(line.qty), new Set());
      const plannedByItem = new Map<string, number>();
      const rows: JsonRecord[] = [];
      for (const value of body.workOrders) {
        validateRecord("work_order", value);
        if (value.planId !== planId) throw new BadRequestException("Work orders must reference the selected production plan");
        const itemId = String(value.itemId);
        const required = requiredByItem.get(itemId) ?? 0;
        const planned = plannedByItem.get(itemId) ?? 0;
        if (required <= 0 || planned + Number(value.qty) > required + 1e-9) {
          throw new BadRequestException("Work-order quantity exceeds the production plan's BOM demand");
        }
        const bom = await getKind(client, user.tenantId, "bom", String(value.bomId));
        if (!bom || bom.itemId !== value.itemId || bom.status !== "active") throw new BadRequestException("Each work order requires the active BOM for its product");
        const date = isDate(value.plannedStart) ? String(value.plannedStart) : new Date().toISOString().slice(0, 10);
        const number = await nextNumber(client, user.tenantId, "work_order", `WO-${date.slice(0, 4)}-`, 5);
        const row = { ...value, id: String(value.id), number, planId } as JsonRecord;
        await putRecord(client, user, "work_order", row);
        rows.push(row);
        plannedByItem.set(itemId, planned + Number(value.qty));
      }
      if (!rows.length) throw new BadRequestException("This plan has no make demand with an active BOM");
      const updatedPlan = { ...plan, status: "confirmed", workOrders: [...new Set([...(plan.workOrders as string[]), ...rows.map((row) => row.number)])] } as JsonRecord;
      await putRecord(client, user, "plan", updatedPlan);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return { plan: updatedPlan, workOrders: rows };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("work-orders/:id/release")
  async releaseWorkOrder(@Req() request: RequestWithCookies, @Param("id") id: string) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    checkWrite(user, ["owner", "manager", "production"], id, {});
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const wo = await getKind(client, user.tenantId, "work_order", id, true);
      if (!wo) throw new NotFoundException("Work order not found");
      if (wo.status !== "draft") throw new ConflictException("Only draft work orders can be released");
      const bom = await getKind(client, user.tenantId, "bom", String(wo.bomId));
      if (!bom || !Array.isArray(bom.routing) || !bom.routing.length) throw new BadRequestException("The pinned BOM must have at least one routing operation");
      const existing = await client.query(
        `SELECT 1 FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'job_card' AND payload->>'woId' = $2 LIMIT 1`,
        [user.tenantId, id],
      );
      if (existing.rowCount) throw new ConflictException("Work order already has job cards");
      const at = new Date().toISOString();
      const cards: JsonRecord[] = [];
      const sortedRouting = (bom.routing as Record<string, unknown>[]).slice().sort((a, b) => Number(a.seq) - Number(b.seq));
      for (const op of sortedRouting) {
        const number = await nextNumber(client, user.tenantId, "job_card", `JC-${at.slice(0, 4)}-`, 5);
        const card = {
          id: `jc_${randomUUID().replace(/-/g, "").slice(0, 16)}`, number, woId: id, seq: op.seq, wcId: op.wcId,
          status: "open", qtyPlanned: wo.qty, good: 0, reject: 0,
          plannedMin: Math.round(Number(op.setupMin) + Number(op.runMin) * Number(wo.qty)), actualMin: 0,
        } as JsonRecord;
        validateRecord("job_card", card);
        await putRecord(client, user, "job_card", card);
        cards.push(card);
      }
      const updated = {
        ...wo, status: "released",
        activities: [{ id: `a_${randomUUID().replace(/-/g, "").slice(0, 12)}`, at, user: user.name, kind: "status", text: `Released · ${cards.length} job cards created · BOM ${bom.code} v${bom.version}` }, ...(wo.activities as unknown[])],
      } as JsonRecord;
      await putRecord(client, user, "work_order", updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return { workOrder: updated, jobCards: cards };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("work-orders/:id/issue")
  async issueMaterials(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { qty?: unknown; warehouseId?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    checkWrite(user, ["owner", "manager", "production", "store"], id, {});
    if (!isRecord(body?.qty) || !isReq(body.warehouseId, 64)) throw new BadRequestException("Warehouse and issue quantities are required");
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const wo = await getKind(client, user.tenantId, "work_order", id, true);
      if (!wo || !["released", "in_progress"].includes(String(wo.status))) throw new ConflictException("Only released work orders can issue materials");
      const bom = await getKind(client, user.tenantId, "bom", String(wo.bomId));
      if (!bom) throw new NotFoundException("Pinned BOM not found");
      const source = await warehouse(client, user.tenantId, String(body.warehouseId));
      const issue = body.qty as Record<string, unknown>;
      const lines = (bom.lines as Record<string, unknown>[]).filter((line) => line.issueMethod === "manual");
      const at = new Date().toISOString();
      const moves: Record<string, unknown>[] = [];
      const issued = { ...(wo.issued as Record<string, number>) };
      for (const [itemId, rawQty] of Object.entries(issue)) {
        const qty = Number(rawQty);
        if (!isNum(qty) || qty < 0) throw new BadRequestException("Issue quantities must be non-negative numbers");
        if (qty === 0) continue;
        const line = lines.find((candidate) => candidate.itemId === itemId);
        if (!line) throw new BadRequestException("Only manual-issue BOM components can be issued here");
        const max = Number(wo.qty) * Number(line.qty) * (1 + Number(line.scrapPct) / 100) - (issued[itemId] ?? 0);
        if (qty > max + 1e-9) throw new BadRequestException(`Issue quantity exceeds the remaining requirement for ${itemId}`);
        moves.push(...await postStockOut(client, user.tenantId, user.userId, user.name, itemId, source.id, qty, "issue", String(wo.number), at));
        issued[itemId] = +((issued[itemId] ?? 0) + qty).toFixed(2);
      }
      if (!moves.length) throw new BadRequestException("Enter a positive quantity for at least one component");
      const updated = {
        ...wo, issued, moves: [...(wo.moves as unknown[]), ...moves],
        activities: [{ id: `a_${randomUUID().replace(/-/g, "").slice(0, 12)}`, at, user: user.name, kind: "status", text: `Materials issued · ${moves.length} stock movement(s)` }, ...(wo.activities as unknown[])],
      } as JsonRecord;
      await putRecord(client, user, "work_order", updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return { workOrder: updated };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("work-orders/:id/report")
  async reportProduction(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { good?: unknown; reject?: unknown; reason?: unknown; warehouseId?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    checkWrite(user, ["owner", "manager", "production"], id, {});
    if (!isNonNeg(body?.good) || !isNonNeg(body?.reject) || !isStr(body.reason, 120) || !isReq(body.warehouseId, 64) ||
        Number(body.good) + Number(body.reject) <= 0 || (Number(body.reject) > 0 && !String(body.reason).trim())) {
      throw new BadRequestException("Good/reject quantities, reject reason and receipt warehouse are required");
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const wo = await getKind(client, user.tenantId, "work_order", id, true);
      if (!wo || wo.status !== "in_progress") throw new ConflictException("Production can only be reported against an in-progress work order");
      const good = Number(body.good);
      const reject = Number(body.reject);
      if (Number(wo.produced) + Number(wo.rejected) + good + reject > Number(wo.qty) + 1e-9) {
        throw new BadRequestException("Reported quantity exceeds the released work-order quantity");
      }
      const bom = await getKind(client, user.tenantId, "bom", String(wo.bomId));
      if (!bom) throw new NotFoundException("Pinned BOM not found");
      const receiptWarehouse = await warehouse(client, user.tenantId, String(body.warehouseId));
      const scrapWarehouse = reject > 0 ? await warehouse(client, user.tenantId, "SCR") : receiptWarehouse;
      const at = new Date().toISOString();
      const moves: Record<string, unknown>[] = [];
      const issued = { ...(wo.issued as Record<string, number>) };
      for (const line of bom.lines as Record<string, unknown>[]) {
        if (line.issueMethod !== "backflush") continue;
        const qty = (good + reject) * Number(line.qty) * (1 + Number(line.scrapPct) / 100);
        if (qty <= 0) continue;
        const item = await requireItem(client, user.tenantId, String(line.itemId));
        const source = item.type === "wip"
          ? await defaultWarehouse(client, user.tenantId, "production", "wip")
          : await defaultWarehouse(client, user.tenantId, "receipts", "stores");
        moves.push(...await postStockOut(client, user.tenantId, user.userId, user.name, String(line.itemId), source.id, qty, "backflush", String(wo.number), at));
        issued[String(line.itemId)] = +((issued[String(line.itemId)] ?? 0) + qty).toFixed(2);
      }
      const stockMoves = [
        ...await postStockIn(client, user.tenantId, user.userId, user.name, String(wo.itemId), receiptWarehouse.id, good, "fg_receipt", String(wo.number), at),
        ...await postStockIn(client, user.tenantId, user.userId, user.name, String(wo.itemId), scrapWarehouse.id, reject, "scrap", String(wo.number), at),
      ];
      moves.push(...stockMoves);
      const cards = await client.query(
        `SELECT id, payload FROM ${MFG_TABLE} WHERE tenant_id = $1 AND kind = 'job_card' AND payload->>'woId' = $2 ORDER BY (payload->>'seq')::int DESC LIMIT 1 FOR UPDATE`,
        [user.tenantId, id],
      );
      if (!cards.rowCount) throw new ConflictException("Release the work order before reporting production");
      const lastCard = cards.rows[0].payload as JsonRecord;
      const updatedCard = { ...lastCard, good: Number(lastCard.good) + good, reject: Number(lastCard.reject) + reject, lastEventAt: at };
      await putRecord(client, user, "job_card", updatedCard);
      const updated = {
        ...wo, produced: Number(wo.produced) + good, rejected: Number(wo.rejected) + reject, issued,
        status: "in_progress",
        moves: [...(wo.moves as unknown[]), ...moves],
        activities: [{ id: `a_${randomUUID().replace(/-/g, "").slice(0, 12)}`, at, user: user.name, kind: "status", text: `Reported ${good} good${reject ? `, ${reject} rejected (${String(body.reason)})` : ""} · ${moves.length} stock movement(s)` }, ...(wo.activities as unknown[])],
      } as JsonRecord;
      await putRecord(client, user, "work_order", updated);
      if (reject > 0) {
        const scrapNumber = await nextNumber(client, user.tenantId, "scrap", `SCR-${at.slice(0, 4)}-`, 4);
        const scrap = {
          id: `scr_${randomUUID().replace(/-/g, "").slice(0, 16)}`, number: scrapNumber, date: at.slice(0, 10), type: "scrap",
          woId: id, itemId: wo.itemId, qty: reject, reason: body.reason, wcId: "wc7", note: "Reported from work order",
        } as JsonRecord;
        await putRecord(client, user, "scrap", scrap);
      }
      await flushAudit(client, user);
      await client.query("COMMIT");
      return { workOrder: updated, jobCard: updatedCard };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
