import { BadRequestException, Body, Controller, Get, Param, Put, Req } from "@nestjs/common";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { requireFeature, requireTenantUser } from "./tenant-guard";
import { checkWrite, isDate, isNonNeg, isReq, isStr, type KindSpec, listRecords, saveRecord, TABLES, validateParty } from "./tenant-records";

/*
 * Purchase module API for tenant users: vendors, requisitions, RFQs, purchase orders,
 * goods receipts (GRN) and purchase bills. Scoped to the signed-in user's tenant; needs "core.erp".
 */

/** Roles that have the Purchase module. */
const WRITE_ROLES = ["owner", "manager", "production", "store", "accountant", "sales"];
const PO_STATUSES = ["draft", "pending_approval", "approved", "partially_received", "received", "closed", "cancelled"];
const BILL_STATUSES = ["draft", "matched", "mismatch", "pending_approval", "posted"];
const RFQ_STATUSES = ["draft", "sent", "quotes_received", "awarded", "cancelled"];

const lines = (v: unknown, check: (l: Record<string, unknown>) => boolean) =>
  Array.isArray(v) && v.length > 0 && v.length <= 500 && v.every((l) => l && typeof l === "object" && isReq(l.id, 64) && isReq(l.itemId, 64) && check(l));
const activities = (v: unknown) => Array.isArray(v) && v.length <= 1000;
const strings = (v: unknown) => Array.isArray(v) && v.length <= 200 && v.every((x) => isStr(x, 40));

export const PURCHASE_KINDS: Record<string, KindSpec> = {
  vendor: {
    numberField: "code",
    series: () => ({ prefix: "V-", width: 4 }),
    validate: (r) => {
      validateParty(r, "Vendor");
      if (!Array.isArray(r.type) || !r.type.length || !r.type.every((t) => t === "vendor" || t === "job_worker")) throw new BadRequestException("Invalid vendor type");
      if (r.msme !== undefined && typeof r.msme !== "boolean") throw new BadRequestException("Invalid MSME flag");
      return new Date().toISOString().slice(0, 10);
    },
  },
  requisition: {
    numberField: "number",
    series: (d) => ({ prefix: `PR-${d.slice(0, 4)}-`, width: 5 }),
    validate: (r) => {
      if (!isDate(r.date) || !isDate(r.requiredBy) || !isReq(r.itemId, 64) || !isNonNeg(r.qty) || !((r.qty as number) > 0)) throw new BadRequestException("Item, quantity and dates are required");
      if (!["shortage", "reorder", "manual"].includes(String(r.source)) || !["open", "converted", "cancelled"].includes(String(r.status))) throw new BadRequestException("Invalid requisition");
      if (!isStr(r.sourceRef, 120) || !isStr(r.requestedBy, 120)) throw new BadRequestException("Invalid requisition details");
      return r.date as string;
    },
    refs: (r) => [["vendor", r.vendorId]],
  },
  rfq: {
    numberField: "number",
    series: (d) => ({ prefix: `RFQ-${d.slice(0, 4)}-`, width: 5 }),
    validate: (r) => {
      if (!isDate(r.date) || !isDate(r.quoteDue) || !isReq(r.title, 200)) throw new BadRequestException("Title and dates are required");
      if (!RFQ_STATUSES.includes(String(r.status))) throw new BadRequestException("Invalid RFQ status");
      if (!lines(r.lines, (l) => isNonNeg(l.qty))) throw new BadRequestException("Add at least one item");
      if (!Array.isArray(r.vendors) || !r.vendors.length || r.vendors.length > 50 || !r.vendors.every((v) => v && typeof v === "object" && isReq(v.vendorId, 64))) throw new BadRequestException("Add at least one vendor");
      if (!strings(r.prNumbers) || !activities(r.activities)) throw new BadRequestException("Invalid RFQ details");
      return r.date as string;
    },
    // The awarded PO is saved at the same moment as the RFQ, so it isn't checked here.
    refs: (r) => (r.vendors as { vendorId: string }[]).map((v): [string, unknown] => ["vendor", v.vendorId]),
  },
  order: {
    numberField: "number",
    series: (d) => ({ prefix: `PO-${d.slice(0, 4)}-`, width: 5 }),
    validate: (r) => {
      if (!isDate(r.date) || !isDate(r.expectedDate)) throw new BadRequestException("Order and expected dates are required");
      if (!PO_STATUSES.includes(String(r.status))) throw new BadRequestException("Invalid PO status");
      if (!lines(r.lines, (l) => isNonNeg(l.qty) && isNonNeg(l.rate) && isNonNeg(l.received))) throw new BadRequestException("Add at least one valid line");
      if (!isNonNeg(r.paymentTermsDays) || !isStr(r.notes, 4000) || !strings(r.prNumbers) || !strings(r.grns) || !strings(r.bills) || !activities(r.activities)) throw new BadRequestException("Invalid PO details");
      return r.date as string;
    },
    refs: (r) => [["vendor", r.vendorId]],
  },
  receipt: {
    numberField: "number",
    series: (d) => ({ prefix: `GRN-${d.slice(0, 4)}-`, width: 5 }),
    validate: (r) => {
      if (!isDate(r.date) || !["draft", "posted"].includes(String(r.status)) || !isReq(r.warehouseId, 64)) throw new BadRequestException("Invalid goods receipt");
      if (!lines(r.lines, (l) => isNonNeg(l.received) && isNonNeg(l.accepted) && isNonNeg(l.rejected))) throw new BadRequestException("Invalid receipt lines");
      if (!isStr(r.vendorChallan, 60) || !isStr(r.vehicle, 40) || !activities(r.activities)) throw new BadRequestException("Invalid receipt details");
      return r.date as string;
    },
    refs: (r) => [["vendor", r.vendorId], ["order", r.poId]],
  },
  bill: {
    numberField: "number",
    series: (d) => ({ prefix: `PB-${d.slice(0, 4)}-`, width: 5 }),
    validate: (r) => {
      if (!isDate(r.date) || !isDate(r.dueDate) || !BILL_STATUSES.includes(String(r.status))) throw new BadRequestException("Invalid bill");
      if (!lines(r.lines, (l) => isNonNeg(l.billQty) && isNonNeg(l.billRate) && isNonNeg(l.grnQty) && isNonNeg(l.poRate))) throw new BadRequestException("Invalid bill lines");
      if (!isStr(r.vendorBillNo, 60) || !strings(r.grnNumbers) || !activities(r.activities)) throw new BadRequestException("Invalid bill details");
      return r.date as string;
    },
    refs: (r) => [["vendor", r.vendorId], ["order", r.poId]],
  },
};

@Controller("v1/tenant/purchase")
export class TenantPurchaseController {
  constructor(private readonly database: Database) {}

  @Get()
  async state(@Req() request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const of = await listRecords(this.database, TABLES.purchase, user.tenantId);
    return {
      vendors: of("vendor").reverse(),
      requisitions: of("requisition"),
      rfqs: of("rfq"),
      orders: of("order"),
      receipts: of("receipt"),
      bills: of("bill"),
    };
  }

  @Put(":kind/:id")
  async save(@Req() request: RequestWithCookies, @Param("kind") kind: string, @Param("id") id: string, @Body() body: { record?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const record = checkWrite(user, WRITE_ROLES, id, body?.record);
    return saveRecord(this.database, TABLES.purchase, user, PURCHASE_KINDS, kind, id, record);
  }
}
