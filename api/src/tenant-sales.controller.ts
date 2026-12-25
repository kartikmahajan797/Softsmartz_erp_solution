import { BadRequestException, Body, Controller, Get, Param, Put, Req } from "@nestjs/common";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { requireFeature, requireTenantUser } from "./tenant-guard";
import { checkWrite, fy, isDate, isNonNeg, isNum, isReq, isStr, type KindSpec, listRecords, saveRecord, TABLES, validateParty } from "./tenant-records";

/*
 * Sales module API for tenant users: customers, quotations, sales orders and delivery challans.
 * Every query is scoped to the signed-in user's tenant. Needs the "core.erp" feature.
 */

/** Roles that may create or change sales records (the roles that have the Sales module). */
const WRITE_ROLES = ["owner", "manager", "accountant", "sales"];
const SO_STATUSES = ["draft", "pending_approval", "confirmed", "partially_delivered", "delivered", "closed", "cancelled"];
const QT_STATUSES = ["draft", "sent", "accepted", "rejected", "expired"];

function validLines(lines: unknown) {
  return (
    Array.isArray(lines) && lines.length > 0 && lines.length <= 500 &&
    lines.every(
      (l) =>
        l && typeof l === "object" && isReq(l.id, 64) && isReq(l.itemId, 64) &&
        isNonNeg(l.qty) && isNonNeg(l.rate) && isNum(l.discountPct) && l.discountPct >= 0 && l.discountPct <= 100 &&
        (l.delivered === undefined || isNonNeg(l.delivered)) && (l.invoiced === undefined || isNonNeg(l.invoiced)),
    )
  );
}

const KINDS: Record<string, KindSpec> = {
  customer: {
    numberField: "code",
    series: () => ({ prefix: "C-", width: 4 }),
    validate: (r) => validateParty(r, "Customer"),
    fixed: () => ({ type: ["customer"] }),
  },
  quotation: {
    numberField: "number",
    series: (d) => ({ prefix: `QT-${d.slice(0, 4)}-`, width: 5 }),
    validate: (r) => {
      if (!isReq(r.customerId, 64) || !isDate(r.date) || !isDate(r.validTill)) throw new BadRequestException("Customer and dates are required");
      if (!QT_STATUSES.includes(String(r.status))) throw new BadRequestException("Invalid quotation status");
      if (!isNonNeg(r.amount)) throw new BadRequestException("Invalid amount");
      if (r.lines !== undefined && !validLines(r.lines)) throw new BadRequestException("Invalid quotation lines");
      return r.date as string;
    },
    refs: (r) => [["customer", r.customerId]],
  },
  order: {
    numberField: "number",
    series: (d) => ({ prefix: `SO-${d.slice(0, 4)}-`, width: 5 }),
    validate: (r) => {
      if (!isReq(r.customerId, 64) || !isDate(r.date) || !isDate(r.deliveryDate)) throw new BadRequestException("Customer and dates are required");
      if (!SO_STATUSES.includes(String(r.status))) throw new BadRequestException("Invalid order status");
      if (!validLines(r.lines)) throw new BadRequestException("Add at least one valid line");
      if (!isNonNeg(r.paymentTermsDays) || !isStr(r.customerPo, 80) || !isStr(r.notes, 4000)) throw new BadRequestException("Invalid order details");
      if (!Array.isArray(r.activities) || r.activities.length > 1000) throw new BadRequestException("Invalid activity log");
      return r.date as string;
    },
    refs: (r) => [["customer", r.customerId]],
  },
  price_list: {
    numberField: "code",
    series: () => ({ prefix: "PL-", width: 3 }),
    validate: (r) => {
      if (!isReq(r.name, 200) || !["standard", "customer", "volume"].includes(String(r.type))) throw new BadRequestException("Name and type are required");
      if (!isDate(r.validFrom) || (r.validTo !== "" && (!isDate(r.validTo) || String(r.validTo) < String(r.validFrom)))) throw new BadRequestException("Invalid validity dates");
      if (!Array.isArray(r.customers) || r.customers.length > 1000 || !r.customers.every((c) => isReq(c, 64))) throw new BadRequestException("Invalid customers");
      if (typeof r.active !== "boolean" || !isNonNeg(r.priority) || !isStr(r.notes, 2000)) throw new BadRequestException("Invalid price list details");
      const ok = (l: any) => l && isReq(l.itemId, 64) && isNonNeg(l.rate) && isNonNeg(l.discountPct) && l.discountPct <= 100 && Array.isArray(l.slabs) && l.slabs.length <= 50 && l.slabs.every((s: any) => s && isNonNeg(s.minQty) && isNonNeg(s.rate));
      if (!Array.isArray(r.lines) || r.lines.length > 5000 || !r.lines.every(ok)) throw new BadRequestException("Invalid price lines");
      return r.validFrom as string;
    },
    refs: (r) => (r.customers as string[]).map((c): [string, unknown] => ["customer", c]),
  },
  delivery: {
    numberField: "number",
    series: (d) => ({ prefix: `DC/${fy(d)}/`, width: 4 }),
    validate: (r) => {
      if (!isReq(r.customerId, 64) || !isReq(r.soNumber, 40) || !isDate(r.date)) throw new BadRequestException("Order, customer and date are required");
      if (!["draft", "posted"].includes(String(r.status)) || !isNonNeg(r.qty) || !isNonNeg(r.value) || !isStr(r.vehicle, 40)) throw new BadRequestException("Invalid delivery");
      return r.date as string;
    },
    refs: (r) => [["customer", r.customerId]],
  },
};

@Controller("v1/tenant/sales")
export class TenantSalesController {
  constructor(private readonly database: Database) {}

  @Get()
  async state(@Req() request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const of = await listRecords(this.database, TABLES.sales, user.tenantId);
    return { customers: of("customer").reverse(), quotations: of("quotation"), orders: of("order"), deliveries: of("delivery"), priceLists: of("price_list") };
  }

  /** Create or replace one record. New records get the next number in their series. */
  @Put(":kind/:id")
  async save(@Req() request: RequestWithCookies, @Param("kind") kind: string, @Param("id") id: string, @Body() body: { record?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const record = checkWrite(user, WRITE_ROLES, id, body?.record);
    return saveRecord(this.database, TABLES.sales, user, KINDS, kind, id, record);
  }
}
