import { BadRequestException, Body, Controller, Get, Param, Put, Req } from "@nestjs/common";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { hidesCost, maskAdjustment, maskItem, maskMovement, restoreCosts } from "./tenant-costs";
import { requireFeature, requireTenantUser } from "./tenant-guard";
import { checkWrite, isDate, isNonNeg, isNum, isReq, isStr, type KindSpec, listRecords, saveRecord, TABLES, today } from "./tenant-records";

/*
 * Inventory module API for tenant users: warehouses, the item master, the stock ledger (movements), adjustments,
 * transfers and stock counts. Stock balances are not stored: the app derives them from the ledger,
 * which every document that moves stock (GRN, delivery, job-work challan, adjustment, transfer,
 * count) appends to. Scoped to the signed-in user's tenant; needs "core.erp".
 */

/** Roles that have the Inventory module. */
const WRITE_ROLES = ["owner", "manager", "production", "store", "sales"];
/** Ledger entries are also written by sales (deliveries) and purchase (GRNs) users. */
const MOVEMENT_ROLES = [...WRITE_ROLES, "accountant"];

const MOVEMENT_TYPES = [
  "opening", "grn", "issue", "backflush", "fg_receipt", "scrap", "transfer_out", "transfer_in",
  "jw_out", "jw_in", "adjustment", "count_variance", "dispatch",
];
const ITEM_TYPES = ["raw", "wip", "fg", "consumable"];
const COUNT_STATUSES = ["counting", "submitted", "approved", "posted", "rejected"];
const ADJ_STATUSES = ["pending_approval", "posted", "rejected"];

const activities = (v: unknown) => Array.isArray(v) && v.length <= 1000;
const yearOf = (d: string) => d.slice(0, 4);

function validateMove(r: Record<string, unknown>, kind: "adjustment" | "transfer") {
  if (!isDate(r.date) || !isReq(r.itemId, 64) || !isReq(r.batch, 60) || !isReq(r.fromWh, 64)) throw new BadRequestException("Item, batch, warehouse and date are required");
  if (!isNum(r.qty) || r.qty === 0 || (kind === "transfer" && (r.qty as number) < 0)) throw new BadRequestException("Invalid quantity");
  if (!ADJ_STATUSES.includes(String(r.status)) || r.kind !== kind) throw new BadRequestException(`Invalid ${kind}`);
  if (kind === "transfer" && (!isReq(r.toWh, 64) || r.toWh === r.fromWh)) throw new BadRequestException("Destination must differ from source");
  if (!isStr(r.reason, 120) || !isStr(r.note, 2000) || !isStr(r.by, 120)) throw new BadRequestException(`Invalid ${kind} details`);
  return r.date as string;
}

const WH_TYPES = ["stores", "wip", "hold", "scrap", "jobwork"];
const WH_USES = ["receipts", "production", "dispatch"];

const KINDS: Record<string, KindSpec> = {
  warehouse: {
    numberField: "code",
    series: () => ({ prefix: "", width: 0 }),
    numberFrom: (r) => String(r.code),
    validate: (r) => {
      if (!isReq(r.code, 20) || !/^[A-Z0-9-]+$/.test(r.code as string)) throw new BadRequestException("Warehouse code: use capitals, digits and hyphens");
      if (!isReq(r.name, 120) || !WH_TYPES.includes(String(r.type))) throw new BadRequestException("Name and type are required");
      if (r.defaultFor !== undefined && r.defaultFor !== null && !WH_USES.includes(String(r.defaultFor))) throw new BadRequestException("Invalid default use");
      if (r.type === "jobwork" && !isReq(r.partyId, 64)) throw new BadRequestException("A job-worker warehouse needs its job-worker");
      if (r.active !== undefined && typeof r.active !== "boolean") throw new BadRequestException("Invalid active flag");
      return today();
    },
  },
  item: {
    numberField: "code",
    series: () => ({ prefix: "", width: 0 }),
    numberFrom: (r) => String(r.code),
    validate: (r) => {
      if (!isReq(r.code, 40) || !/^[A-Z0-9-]+$/.test(r.code as string)) throw new BadRequestException("Item code: use capitals, digits and hyphens");
      if (!isReq(r.name, 200) || !isStr(r.nameHi, 200) || !isReq(r.category, 80) || !isReq(r.uom, 20)) throw new BadRequestException("Name, category and UoM are required");
      if (!ITEM_TYPES.includes(String(r.type))) throw new BadRequestException("Invalid item type");
      if (!isStr(r.hsn, 8) || !/^\d{4,8}$/.test(r.hsn as string) || !isNonNeg(r.gstRate)) throw new BadRequestException("Invalid HSN or GST rate");
      if (!isNonNeg(r.reorderLevel) || !isNonNeg(r.reorderQty) || !isNonNeg(r.standardCost)) throw new BadRequestException("Invalid reorder or cost values");
      if (!Array.isArray(r.uoms) || !r.uoms.length || r.uoms.length > 20 || !r.uoms.every((u) => u && isReq(u.uom, 20) && isNum(u.factor) && u.factor > 0)) throw new BadRequestException("Invalid UoM conversions");
      if (!activities(r.activities)) throw new BadRequestException("Invalid activity log");
      return today();
    },
  },
  movement: {
    numberField: "number",
    series: () => ({ prefix: "", width: 0 }),
    numberFrom: (_r, id) => id,
    appendOnly: true,
    validate: (r) => {
      if (!isReq(r.itemId, 64) || !isReq(r.warehouseId, 64) || !isReq(r.batch, 60) || !isReq(r.doc, 80) || !isStr(r.by, 120)) throw new BadRequestException("Item, warehouse, batch and document are required");
      if (!MOVEMENT_TYPES.includes(String(r.type)) || !isNum(r.qty) || !isNonNeg(r.unitCost)) throw new BadRequestException("Invalid stock movement");
      if (typeof r.at !== "string" || !isDate(r.at.slice(0, 10))) throw new BadRequestException("Invalid movement time");
      return r.at.slice(0, 10);
    },
  },
  adjustment: {
    numberField: "number",
    series: (d) => ({ prefix: `ADJ-${yearOf(d)}-`, width: 4 }),
    validate: (r) => validateMove(r, "adjustment"),
  },
  transfer: {
    numberField: "number",
    series: (d) => ({ prefix: `TRF-${yearOf(d)}-`, width: 4 }),
    validate: (r) => validateMove(r, "transfer"),
  },
  count: {
    numberField: "number",
    series: (d) => ({ prefix: `CNT-${yearOf(d)}-`, width: 4 }),
    validate: (r) => {
      if (!isDate(r.date) || !isReq(r.warehouseId, 64) || !COUNT_STATUSES.includes(String(r.status))) throw new BadRequestException("Invalid stock count");
      if (typeof r.blind !== "boolean" || !isStr(r.countedBy, 120)) throw new BadRequestException("Invalid stock count details");
      const lines = r.lines;
      if (!Array.isArray(lines) || lines.length > 2000 || !lines.every((l) => l && isReq(l.id, 64) && isReq(l.itemId, 64) && isReq(l.batch, 60) && isNum(l.system) && (l.counted === null || isNonNeg(l.counted)))) {
        throw new BadRequestException("Invalid count lines");
      }
      return r.date as string;
    },
  },
};

@Controller("v1/tenant/inventory")
export class TenantInventoryController {
  constructor(private readonly database: Database) {}

  @Get()
  async state(@Req() request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const of = await listRecords(this.database, TABLES.inventory, user.tenantId);
    const hide = hidesCost(user.role);
    const show = (kind: string, mask: (r: any) => any) => (hide ? of(kind).map(mask) : of(kind));
    return {
      warehouses: of("warehouse").reverse(),
      items: show("item", maskItem).reverse(),
      movements: show("movement", maskMovement),
      adjustments: [...show("adjustment", maskAdjustment), ...show("transfer", maskAdjustment)].sort((a, b) => String(b.date).localeCompare(String(a.date))),
      counts: of("count"),
    };
  }

  @Put(":kind/:id")
  async save(@Req() request: RequestWithCookies, @Param("kind") kind: string, @Param("id") id: string, @Body() body: { record?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const record = checkWrite(user, kind === "movement" ? MOVEMENT_ROLES : WRITE_ROLES, id, body?.record);
    if (!hidesCost(user.role)) return saveRecord(this.database, TABLES.inventory, user, KINDS, kind, id, record);
    const saved = await saveRecord(this.database, TABLES.inventory, user, KINDS, kind, id, await restoreCosts(this.database.pool, user.tenantId, kind, id, record));
    return kind === "item" ? maskItem(saved) : kind === "movement" ? maskMovement(saved) : kind === "adjustment" ? maskAdjustment(saved) : saved;
  }
}
