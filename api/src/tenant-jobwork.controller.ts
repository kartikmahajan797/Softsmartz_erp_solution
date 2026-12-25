import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Put, Req } from "@nestjs/common";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { flushAudit, noteRecord } from "./tenant-audit";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { requireFeature, requireTenantUser, type TenantUserIdentity } from "./tenant-guard";
import { checkWrite, fy, isDate, isNonNeg, isReq, isStr, today } from "./tenant-records";

const JW_TABLE = "tenant_jobwork_records";
const INV_TABLE = "tenant_inventory_records";
const WRITE_ROLES = ["owner", "manager", "production", "store", "accountant"];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
type JsonRecord = Record<string, unknown> & { id: string; number: string };
type StockLot = { qty: number; unitCost: number; receivedOn: string };

function validateChallan(record: Record<string, unknown>) {
  const lines = record.lines;
  if (!isReq(record.id, 64) || !isReq(record.jobWorkerId, 64) || !isReq(record.process, 200) ||
      !["input", "capital"].includes(String(record.goodsClass)) || !isDate(record.date) ||
      record.status !== "draft" || !isStr(record.vehicle, 40) ||
      !Array.isArray(lines) || !lines.length || lines.length > 500 ||
      !lines.every((line) => isRecord(line) && isReq(line.id, 64) &&
        (record.goodsClass === "capital"
          ? isReq(line.description, 200) && !isReq(line.itemId, 64)
          : isReq(line.itemId, 64) && !isReq(line.description, 200)) &&
        isNonNeg(line.qty) && Number(line.qty) > 0 && isReq(line.uom, 20) &&
        isNonNeg(line.valuePerUnit) && isNonNeg(line.returned) && isNonNeg(line.loss) &&
        isNonNeg(line.scrapReturned) && Number(line.returned) === 0 && Number(line.loss) === 0 &&
        Number(line.scrapReturned) === 0)) {
    throw new BadRequestException("Invalid job-work draft");
  }
  const lineIds = (lines as Record<string, unknown>[]).map((line) => String(line.id));
  if (new Set(lineIds).size !== lineIds.length) throw new BadRequestException("Challan line ids must be unique");
}

async function getChallan(client: PoolClient, tenantId: string, id: string, lock = false): Promise<JsonRecord | undefined> {
  const result = await client.query(
    `SELECT payload FROM ${JW_TABLE} WHERE tenant_id = $1 AND kind = 'challan' AND id = $2${lock ? " FOR UPDATE" : ""}`,
    [tenantId, id],
  );
  return result.rows[0]?.payload as JsonRecord | undefined;
}

async function putChallan(client: PoolClient, user: TenantUserIdentity, challan: JsonRecord) {
  const old = await client.query(`SELECT payload FROM ${JW_TABLE} WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [user.tenantId, "challan", challan.id]);
  noteRecord(user, "Job-work", "Job-work challan", challan.number, old.rows[0]?.payload, challan as Record<string, unknown>);
  await client.query(
    `INSERT INTO ${JW_TABLE} (tenant_id, kind, id, number, payload, created_by)
     VALUES ($1, 'challan', $2, $3, $4::jsonb, $5)
     ON CONFLICT (tenant_id, kind, id)
     DO UPDATE SET number = EXCLUDED.number, payload = EXCLUDED.payload, updated_at = now()`,
    [user.tenantId, challan.id, challan.number, JSON.stringify(challan), user.userId],
  );
}

async function nextChallanNumber(client: PoolClient, tenantId: string, date: string) {
  const prefix = `JWC/${fy(date)}/`;
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${JW_TABLE}:${tenantId}:challan-number:${prefix}`]);
  const result = await client.query(
    `SELECT COALESCE(MAX((regexp_match(number, '/([0-9]+)$'))[1]::int), 0) AS n
     FROM ${JW_TABLE} WHERE tenant_id = $1 AND kind = 'challan' AND number LIKE $2`,
    [tenantId, `${prefix}%`],
  );
  return `${prefix}${String(Number(result.rows[0].n) + 1).padStart(4, "0")}`;
}

async function nextReceiptNumber(client: PoolClient, tenantId: string, date: string) {
  const prefix = `JWR/${fy(date)}/`;
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${JW_TABLE}:${tenantId}:receipt-number:${prefix}`]);
  const result = await client.query(
    `SELECT COALESCE(MAX((regexp_match(receipts.value->>'number', '/([0-9]+)$'))[1]::int), 0) AS n
     FROM ${JW_TABLE} AS records
     CROSS JOIN LATERAL jsonb_array_elements(records.payload->'receipts') AS receipts(value)
     WHERE records.tenant_id = $1 AND records.kind = 'challan' AND receipts.value->>'number' LIKE $2`,
    [tenantId, `${prefix}%`],
  );
  return `${prefix}${String(Number(result.rows[0].n) + 1).padStart(4, "0")}`;
}

async function requireJobWorker(client: PoolClient, tenantId: string, id: string) {
  const result = await client.query(
    `SELECT payload FROM tenant_purchase_records WHERE tenant_id = $1 AND kind = 'vendor' AND id = $2`,
    [tenantId, id],
  );
  const party = result.rows[0]?.payload as Record<string, unknown> | undefined;
  if (!party || !Array.isArray(party.type) || !party.type.includes("job_worker")) {
    throw new BadRequestException("Job-worker not found in this tenant's vendor master");
  }
  return party;
}

async function requireItem(client: PoolClient, tenantId: string, id: string) {
  const result = await client.query(
    `SELECT payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'item' AND id = $2`,
    [tenantId, id],
  );
  if (!result.rowCount) throw new BadRequestException("Item not found in this tenant's inventory");
  return result.rows[0].payload as Record<string, unknown>;
}

async function defaultWarehouse(client: PoolClient, tenantId: string, use: string, fallbackType: string) {
  const result = await client.query(`SELECT id, payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'warehouse'`, [tenantId]);
  const found = result.rows.find((row) => {
    const warehouse = row.payload as Record<string, unknown>;
    return warehouse.active !== false && warehouse.defaultFor === use;
  }) ?? result.rows.find((row) => {
    const warehouse = row.payload as Record<string, unknown>;
    return warehouse.active !== false && warehouse.type === fallbackType;
  });
  if (!found) throw new BadRequestException(`No active ${fallbackType} warehouse is configured`);
  return { id: String(found.id), record: found.payload as Record<string, unknown> };
}

async function warehouseById(client: PoolClient, tenantId: string, id: string) {
  const result = await client.query(
    `SELECT id, payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'warehouse' AND id = $2`,
    [tenantId, id],
  );
  if (!result.rowCount) throw new BadRequestException("The challan's source warehouse no longer exists in this tenant");
  return { id: String(result.rows[0].id), record: result.rows[0].payload as Record<string, unknown> };
}

async function ensureJobWorkerWarehouse(client: PoolClient, tenantId: string, userId: string, party: Record<string, unknown>) {
  const result = await client.query(`SELECT id, payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'warehouse'`, [tenantId]);
  const found = result.rows.find((row) => {
    const warehouse = row.payload as Record<string, unknown>;
    return warehouse.type === "jobwork" && warehouse.partyId === party.id;
  });
  if (found) {
    const warehouse = found.payload as Record<string, unknown>;
    if (warehouse.active === false) throw new BadRequestException("The job-worker warehouse is inactive");
    return { id: String(found.id), record: warehouse };
  }

  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${INV_TABLE}:${tenantId}:jobwork-warehouse:${party.id}`]);
  const refreshed = await client.query(`SELECT id, payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'warehouse'`, [tenantId]);
  const raced = refreshed.rows.find((row) => {
    const warehouse = row.payload as Record<string, unknown>;
    return warehouse.type === "jobwork" && warehouse.partyId === party.id;
  });
  if (raced) return { id: String(raced.id), record: raced.payload as Record<string, unknown> };

  const base = `JW-${String(party.code ?? "X").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 14) || "X"}`;
  const codes = new Set(refreshed.rows.map((row) => String((row.payload as Record<string, unknown>).code)));
  let code = base;
  for (let suffix = 2; codes.has(code); suffix++) code = `${base.slice(0, 17)}-${suffix}`;
  const id = `wh_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const record = { id, code, name: `JW: ${String(party.name)}`.slice(0, 120), type: "jobwork", partyId: party.id, active: true };
  await client.query(
    `INSERT INTO ${INV_TABLE} (tenant_id, kind, id, number, payload, created_by)
     VALUES ($1, 'warehouse', $2, $3, $4::jsonb, $5)`,
    [tenantId, id, code, JSON.stringify(record), userId],
  );
  return { id, record };
}

async function warehouseByType(client: PoolClient, tenantId: string, type: string) {
  const result = await client.query(`SELECT id, payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'warehouse'`, [tenantId]);
  const found = result.rows.find((row) => {
    const warehouse = row.payload as Record<string, unknown>;
    return warehouse.type === type && warehouse.active !== false;
  });
  if (!found) throw new BadRequestException(`No active ${type} warehouse is configured`);
  return { id: String(found.id), record: found.payload as Record<string, unknown> };
}

async function currentLots(client: PoolClient, tenantId: string, itemId: string, warehouseId: string) {
  const result = await client.query(`SELECT payload FROM ${INV_TABLE} WHERE tenant_id = $1 AND kind = 'movement'`, [tenantId]);
  const lots = new Map<string, StockLot>();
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
    .filter(([, lot]) => lot.qty > 1e-9)
    .sort((a, b) => a[1].receivedOn.localeCompare(b[1].receivedOn) || a[0].localeCompare(b[0]));
}

async function lockStock(client: PoolClient, tenantId: string, locks: { itemId: string; warehouseId: string }[]) {
  const keys = [...new Set(locks.map(({ itemId, warehouseId }) => `${INV_TABLE}:${tenantId}:${itemId}:${warehouseId}`))].sort();
  for (const key of keys) await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
}

async function postMovement(
  client: PoolClient, tenantId: string, userId: string, itemId: string, warehouseId: string, batch: string,
  type: "jw_out" | "jw_in" | "scrap", qty: number, unitCost: number, doc: string, at: string, by: string,
) {
  const id = `mv_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const movement = { id, at, itemId, warehouseId, batch, type, qty, unitCost, doc, by };
  await client.query(
    `INSERT INTO ${INV_TABLE} (tenant_id, kind, id, number, payload, created_by)
     VALUES ($1, 'movement', $2, $2, $3::jsonb, $4)`,
    [tenantId, id, JSON.stringify(movement), userId],
  );
}

function pending(line: Record<string, unknown>) {
  return Number(line.qty) - Number(line.returned) - Number(line.loss) - Number(line.scrapReturned);
}

@Controller("v1/tenant/jobwork")
export class TenantJobworkController {
  constructor(private readonly database: Database) {}

  private async authorize(request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    requireFeature(user, "jobwork");
    return user;
  }

  @Get()
  async state(@Req() request: RequestWithCookies) {
    const user = await this.authorize(request);
    const result = await this.database.pool.query(
      `SELECT payload FROM ${JW_TABLE} WHERE tenant_id = $1 AND kind = 'challan' ORDER BY created_at DESC`,
      [user.tenantId],
    );
    return { challans: result.rows.map((row) => row.payload) };
  }

  @Put("challans/:id")
  async saveDraft(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { record?: unknown }) {
    const user = await this.authorize(request);
    const record = checkWrite(user, WRITE_ROLES, id, body?.record);
    validateChallan(record);
    if (record.id !== id) throw new BadRequestException("Challan id does not match URL");

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${JW_TABLE}:${user.tenantId}:challan:${id}`]);
      const current = await getChallan(client, user.tenantId, id, true);
      if (current && current.status !== "draft") throw new ConflictException("Only draft challans can be edited");
      await requireJobWorker(client, user.tenantId, String(record.jobWorkerId));
      for (const line of record.lines as Record<string, unknown>[]) {
        if (line.description) continue;
        const item = await requireItem(client, user.tenantId, String(line.itemId));
        if (!["raw", "wip", "fg"].includes(String(item.type))) {
          throw new BadRequestException("Job-work lines must reference a raw material, WIP or finished good");
        }
      }
      const number = current?.number ?? await nextChallanNumber(client, user.tenantId, String(record.date));
      const activities = current?.activities ?? [{
        id: `a_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        at: new Date().toISOString(),
        user: user.name,
        kind: "created",
        text: "Draft created",
      }];
      const challan = {
        ...record,
        id,
        number,
        status: "draft",
        ewayBill: undefined,
        lines: (record.lines as Record<string, unknown>[]).map((line) => ({ ...line, sourceWarehouseId: undefined })),
        receipts: current?.receipts ?? [],
        activities,
      } as JsonRecord;
      await putChallan(client, user, challan);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return challan;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("challans/:id/issue")
  async issue(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: {
    ewayBill?: { number?: unknown; validTill?: unknown };
  }) {
    const user = await this.authorize(request);
    checkWrite(user, WRITE_ROLES, id, {});
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${JW_TABLE}:${user.tenantId}:challan:${id}`]);
      const challan = await getChallan(client, user.tenantId, id, true);
      if (!challan) throw new NotFoundException("Challan not found");
      if (challan.status !== "draft") throw new ConflictException("Only draft challans can be issued");
      const party = await requireJobWorker(client, user.tenantId, String(challan.jobWorkerId));
      const tenant = await client.query(`SELECT gstin FROM platform_tenants WHERE id = $1`, [user.tenantId]);
      const companyStateCode = String(tenant.rows[0]?.gstin ?? "").slice(0, 2);
      if (!/^\d{2}$/.test(companyStateCode) || !/^\d{2}$/.test(String(party.stateCode ?? ""))) {
        throw new BadRequestException("Company and job-worker GST state details are required before issuing a challan");
      }
      const interstate = String(party.stateCode) !== companyStateCode;
      let ewayBill: Record<string, string> | undefined;
      if (interstate) {
        if (!isReq(challan.vehicle, 40)) throw new BadRequestException("Vehicle number is required for inter-state movement");
        const number = typeof body?.ewayBill?.number === "string" ? body.ewayBill.number.replace(/\s/g, "") : "";
        const validTill = body?.ewayBill?.validTill;
        const validTillDate = typeof validTill === "string" ? new Date(validTill) : null;
        if (!/^\d{12}$/.test(number) || !validTillDate || !Number.isFinite(validTillDate.getTime()) || validTillDate.getTime() <= Date.now()) {
          throw new BadRequestException("Enter a valid externally issued 12-digit e-way bill number and future validity time");
        }
        ewayBill = { number, generatedAt: new Date().toISOString(), validTill: validTillDate.toISOString() };
      }

      const jobWorkerWarehouse = await ensureJobWorkerWarehouse(client, user.tenantId, user.userId, { ...party, id: challan.jobWorkerId });
      const lines = challan.lines as Record<string, unknown>[];
      const stockLines = lines.filter((line) => !isReq(line.description, 200));
      const sources = new Map<string, { id: string; item: Record<string, unknown> }>();
      for (const line of stockLines) {
        const itemId = String(line.itemId);
        const item = await requireItem(client, user.tenantId, itemId);
        const source = await defaultWarehouse(
          client, user.tenantId,
          item.type === "fg" ? "dispatch" : "production",
          item.type === "fg" ? "stores" : "wip",
        );
        if (!["stores", "wip"].includes(String(source.record.type))) {
          throw new BadRequestException("Job-work stock must be issued from an owned stores or WIP warehouse");
        }
        sources.set(itemId, { id: source.id, item });
      }
      await lockStock(client, user.tenantId, stockLines.flatMap((line) => {
        const itemId = String(line.itemId);
        return [
          { itemId, warehouseId: sources.get(itemId)!.id },
          { itemId, warehouseId: jobWorkerWarehouse.id },
        ];
      }));

      const at = new Date().toISOString();
      for (const line of stockLines) {
        const itemId = String(line.itemId);
        const sourceId = sources.get(itemId)!.id;
        const lots = await currentLots(client, user.tenantId, itemId, sourceId);
        const qty = Number(line.qty);
        const available = lots.reduce((sum, [, lot]) => sum + lot.qty, 0);
        if (available + 1e-9 < qty) throw new BadRequestException(`Insufficient stock for item ${itemId} in its source warehouse`);
        let remaining = qty;
        for (const [batch, lot] of lots) {
          if (remaining <= 1e-9) break;
          const take = Math.min(remaining, lot.qty);
          remaining -= take;
          await postMovement(client, user.tenantId, user.userId, itemId, sourceId, batch, "jw_out", -take, lot.unitCost, String(challan.number), at, user.name);
          await postMovement(client, user.tenantId, user.userId, itemId, jobWorkerWarehouse.id, batch, "jw_out", take, lot.unitCost, String(challan.number), at, user.name);
        }
      }

      const updated = {
        ...challan,
        date: today(),
        status: "issued",
        lines: lines.map((line) => line.description
          ? line
          : { ...line, sourceWarehouseId: sources.get(String(line.itemId))!.id }),
        ...(ewayBill ? { ewayBill } : {}),
        activities: [{
          id: `a_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          at,
          user: user.name,
          kind: "posted",
          text: `Challan issued · stock moved to job-worker warehouse${ewayBill ? ` · external e-way bill ${ewayBill.number} recorded` : ""}`,
        }, ...(challan.activities as unknown[])],
      } as JsonRecord;
      await putChallan(client, user, updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return { challan: updated, jobWorkerWarehouse: jobWorkerWarehouse.record };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("challans/:id/receipts")
  async receive(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: {
    lines?: unknown; charges?: unknown; billNumber?: unknown;
  }) {
    const user = await this.authorize(request);
    checkWrite(user, WRITE_ROLES, id, {});
    if (!Array.isArray(body?.lines) || body.lines.length > 500 ||
        !body.lines.every((line) => isRecord(line) && isReq(line.lineId, 64) &&
          isNonNeg(line.returned) && isNonNeg(line.loss) && isNonNeg(line.scrap)) ||
        !isNonNeg(body.charges) || !isStr(body.billNumber, 60)) {
      throw new BadRequestException("Invalid job-work receipt");
    }
    const receiptLines = body.lines as Record<string, unknown>[];
    if (new Set(receiptLines.map((line) => String(line.lineId))).size !== receiptLines.length) {
      throw new BadRequestException("Receipt line ids must be unique");
    }
    if (!receiptLines.some((line) => Number(line.returned) + Number(line.loss) + Number(line.scrap) > 0)) {
      throw new BadRequestException("Enter a positive returned, loss or scrap quantity");
    }

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${JW_TABLE}:${user.tenantId}:challan:${id}`]);
      const challan = await getChallan(client, user.tenantId, id, true);
      if (!challan) throw new NotFoundException("Challan not found");
      if (!["issued", "partially_returned"].includes(String(challan.status))) {
        throw new ConflictException("Receipts can only be posted against an open challan");
      }
      const challanLines = challan.lines as Record<string, unknown>[];
      const lineById = new Map(challanLines.map((line) => [String(line.id), line]));
      for (const line of receiptLines) {
        const original = lineById.get(String(line.lineId));
        if (!original) throw new BadRequestException("Receipt references a line not on this challan");
        const total = Number(line.returned) + Number(line.loss) + Number(line.scrap);
        if (total - pending(original) > 1e-9) {
          throw new BadRequestException(`Receipt quantities exceed the pending quantity on line ${String(line.lineId)}`);
        }
      }
      const byItem = new Map<string, { returned: number; scrap: number; loss: number; sourceWarehouseId?: string }>();
      for (const receiptLine of receiptLines) {
        const original = lineById.get(String(receiptLine.lineId))!;
        if (original.description) continue;
        const itemId = String(original.itemId);
        const sourceWarehouseId = isReq(original.sourceWarehouseId, 64) ? String(original.sourceWarehouseId) : undefined;
        const totals = byItem.get(itemId) ?? { returned: 0, scrap: 0, loss: 0, sourceWarehouseId };
        if (totals.sourceWarehouseId && sourceWarehouseId && totals.sourceWarehouseId !== sourceWarehouseId) {
          throw new BadRequestException("Duplicate item lines must use the same source warehouse");
        }
        totals.sourceWarehouseId ??= sourceWarehouseId;
        totals.returned += Number(receiptLine.returned);
        totals.scrap += Number(receiptLine.scrap);
        totals.loss += Number(receiptLine.loss);
        byItem.set(itemId, totals);
      }
      const party = await requireJobWorker(client, user.tenantId, String(challan.jobWorkerId));
      const jobWorkerWarehouse = await ensureJobWorkerWarehouse(client, user.tenantId, user.userId, { ...party, id: challan.jobWorkerId });
      const homes = new Map<string, string>();
      for (const itemId of byItem.keys()) {
        const item = await requireItem(client, user.tenantId, itemId);
        const sourceWarehouseId = byItem.get(itemId)!.sourceWarehouseId;
        const home = sourceWarehouseId
          ? await warehouseById(client, user.tenantId, sourceWarehouseId)
          : await defaultWarehouse(
            client, user.tenantId,
            item.type === "fg" ? "dispatch" : "production",
            item.type === "fg" ? "stores" : "wip",
          );
        if (!["stores", "wip"].includes(String(home.record.type))) {
          throw new BadRequestException("The challan source must be an owned stores or WIP warehouse");
        }
        homes.set(itemId, home.id);
      }
      const scrapWarehouse = [...byItem.values()].some((totals) => totals.scrap > 0)
        ? await warehouseByType(client, user.tenantId, "scrap")
        : undefined;
      await lockStock(client, user.tenantId, [...byItem.keys()].flatMap((itemId) => [
        { itemId, warehouseId: jobWorkerWarehouse.id },
        { itemId, warehouseId: homes.get(itemId)! },
        ...(scrapWarehouse ? [{ itemId, warehouseId: scrapWarehouse.id }] : []),
      ]));

      const receiptNumber = await nextReceiptNumber(client, user.tenantId, today());
      const at = new Date().toISOString();
      for (const [itemId, totals] of byItem) {
        const lots = await currentLots(client, user.tenantId, itemId, jobWorkerWarehouse.id);
        const totalOut = totals.returned + totals.scrap + totals.loss;
        const available = lots.reduce((sum, [, lot]) => sum + lot.qty, 0);
        if (available + 1e-9 < totalOut) throw new BadRequestException(`Insufficient job-worker stock for item ${itemId}`);
        let remaining = totalOut;
        let returnRemaining = totals.returned;
        let scrapRemaining = totals.scrap;
        for (const [batch, lot] of lots) {
          if (remaining <= 1e-9) break;
          const take = Math.min(remaining, lot.qty);
          remaining -= take;
          await postMovement(client, user.tenantId, user.userId, itemId, jobWorkerWarehouse.id, batch, "jw_in", -take, lot.unitCost, receiptNumber, at, user.name);
          const returned = Math.min(take, returnRemaining);
          if (returned > 0) {
            await postMovement(client, user.tenantId, user.userId, itemId, homes.get(itemId)!, batch, "jw_in", returned, lot.unitCost, receiptNumber, at, user.name);
            returnRemaining -= returned;
          }
          const scrap = Math.min(take - returned, scrapRemaining);
          if (scrap > 0 && scrapWarehouse) {
            await postMovement(client, user.tenantId, user.userId, itemId, scrapWarehouse.id, batch, "scrap", scrap, lot.unitCost, receiptNumber, at, user.name);
            scrapRemaining -= scrap;
          }
        }
      }

      const receipt = {
        id: `jwr_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
        number: receiptNumber,
        date: today(),
        lines: receiptLines.filter((line) => Number(line.returned) + Number(line.loss) + Number(line.scrap) > 0)
          .map((line) => ({ lineId: line.lineId, returned: line.returned, loss: line.loss, scrap: line.scrap })),
        charges: body.charges,
        billNumber: body.billNumber,
        by: user.name,
      };
      const updatedLines = challanLines.map((line) => {
        const receiptLine = receiptLines.find((candidate) => candidate.lineId === line.id);
        if (!receiptLine) return line;
        return {
          ...line,
          returned: Number(line.returned) + Number(receiptLine.returned),
          loss: Number(line.loss) + Number(receiptLine.loss),
          scrapReturned: Number(line.scrapReturned) + Number(receiptLine.scrap),
        };
      });
      const done = updatedLines.every((line) => pending(line) <= 1e-9);
      const updated = {
        ...challan,
        lines: updatedLines,
        status: done ? "closed" : "partially_returned",
        receipts: [...(challan.receipts as unknown[]), receipt],
        activities: [{
          id: `a_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          at,
          user: user.name,
          kind: "posted",
          text: `Receipt ${receipt.number} posted · ${receiptLines.length} line(s) recorded`,
        }, ...(challan.activities as unknown[])],
      } as JsonRecord;
      await putChallan(client, user, updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return { challan: updated, receipt };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("challans/:id/notes")
  async addNote(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { text?: unknown }) {
    const user = await this.authorize(request);
    checkWrite(user, WRITE_ROLES, id, {});
    if (!isReq(body?.text, 1000)) throw new BadRequestException("Note text is required");
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${JW_TABLE}:${user.tenantId}:challan:${id}`]);
      const challan = await getChallan(client, user.tenantId, id, true);
      if (!challan) throw new NotFoundException("Challan not found");
      const updated = {
        ...challan,
        activities: [{
          id: `a_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          at: new Date().toISOString(),
          user: user.name,
          kind: "note",
          text: String(body.text).trim(),
        }, ...(challan.activities as unknown[])].slice(0, 1000),
      } as JsonRecord;
      await putChallan(client, user, updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return updated;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
