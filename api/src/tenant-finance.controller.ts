import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Req } from "@nestjs/common";
import type { PoolClient } from "pg";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { requireFeature, requireTenantUser, type TenantUserIdentity } from "./tenant-guard";
import { checkWrite, fy, isDate, isNonNeg, isNum, isReq, isStr, issueNumber, listRecords, TABLES } from "./tenant-records";

/*
 * Finance API for tenant users: sales invoices, receipts, vendor payments and credit / debit notes.
 * Unlike the other modules the client never sends a whole record to store: each action is checked and
 * applied here, in one transaction, so balances cannot be overwritten or over-allocated.
 */

/** Sales staff may raise a draft invoice from a delivery; money and posting are for finance roles. */
const DRAFT_ROLES = ["owner", "manager", "accountant", "sales"];
const FINANCE_ROLES = ["owner", "accountant"];
const MONEY_READ_ROLES = ["owner", "manager", "accountant"];
/** Vendor payments above this wait for the owner (approval rule r5 in web/src/lib/store/settings.ts). */
const PAYMENT_APPROVAL_LIMIT = 100_000;
const MODES = ["NEFT", "RTGS", "UPI", "Cheque", "Cash"];
const CREDIT_REASONS = ["Sales return", "Rate difference", "Short supply"];
const DEBIT_REASONS = ["Price escalation"];
/** Rounding allowance in rupees: document totals are rounded to the whole rupee. */
const EPS = 0.5;

type Json = Record<string, any>;
type Kind = "invoice" | "receipt" | "payment" | "credit_note" | "debit_note";
const T = TABLES.finance;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
/** Indian local time, which is how the app shows timestamps. */
const nowIst = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 19);
const event = (label: string, detail: string, tone: string) => ({ at: nowIst(), label, detail, tone });
const bad = (message: string): never => {
  throw new BadRequestException(message);
};

const lineAmount = (l: Json) => l.qty * l.rate * (1 - l.discountPct / 100);
const invoiceTotal = (inv: Json) => Math.round((inv.lines as Json[]).reduce((a, l) => a + lineAmount(l) * (1 + l.gstRate / 100), 0));
const invoiceBalance = (inv: Json) => Math.max(0, r2(invoiceTotal(inv) - inv.paid - (inv.credited ?? 0)));

async function find(client: PoolClient, table: string, tenantId: string, kind: string, by: "id" | "number", value: unknown): Promise<Json | undefined> {
  if (!isReq(value, 64)) return undefined;
  const r = await client.query(`SELECT payload FROM ${table} WHERE tenant_id = $1 AND kind = $2 AND ${by} = $3`, [tenantId, kind, value]);
  return r.rows[0]?.payload;
}

async function insert(client: PoolClient, user: TenantUserIdentity, kind: Kind, prefix: string, record: Json) {
  const number = await issueNumber(client, T, user.tenantId, kind, record.id, { prefix, width: 4 });
  const payload = { ...record, number };
  await client.query(`INSERT INTO ${T} (tenant_id, kind, id, number, payload, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`, [
    user.tenantId, kind, record.id, number, JSON.stringify(payload), user.userId,
  ]);
  return payload as Json;
}

async function update(client: PoolClient, user: TenantUserIdentity, kind: Kind, payload: Json) {
  await client.query(`UPDATE ${T} SET payload = $4::jsonb, updated_at = now() WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [user.tenantId, kind, payload.id, JSON.stringify(payload)]);
  return payload;
}

/** Checked allocations: positive amounts, each document once, not more than the money received or paid. */
function allocationsOf(r: Json): { doc: string; amount: number }[] {
  const list = r.allocations;
  if (!Array.isArray(list) || list.length > 200 || !list.every((a) => a && typeof a === "object" && isReq(a.doc, 40) && isNum(a.amount) && a.amount > 0)) bad("Invalid allocation");
  const clean = (list as Json[]).map((a) => ({ doc: a.doc.trim() as string, amount: r2(a.amount) }));
  if (new Set(clean.map((a) => a.doc)).size !== clean.length) bad("A document is allocated twice");
  if (r2(clean.reduce((a, x) => a + x.amount, 0)) > r2(r.amount)) bad("Allocated more than the amount");
  return clean;
}

function moneyFields(r: Json) {
  if (!isDate(r.date) || !isReq(r.partyId, 64)) bad("Party and date are required");
  if (!isNum(r.amount) || r2(r.amount) <= 0 || r.amount > 1e12) bad("Enter an amount greater than zero");
  if (!MODES.includes(r.mode) || !isReq(r.bank, 80) || !isStr(r.reference, 120)) bad("Invalid payment details");
  return { date: r.date as string, partyId: r.partyId as string, amount: r2(r.amount), mode: r.mode, bank: r.bank, reference: r.reference };
}

@Controller("v1/tenant/finance")
export class TenantFinanceController {
  constructor(private readonly database: Database) {}

  @Get()
  async state(@Req() request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const of = await listRecords(this.database, T, user.tenantId);
    const money = MONEY_READ_ROLES.includes(user.role);
    const newest = (a: Json, b: Json) => String(b.date).localeCompare(String(a.date));
    return {
      invoices: DRAFT_ROLES.includes(user.role) ? of("invoice") : [],
      payments: money ? [...of("receipt"), ...of("payment")].sort(newest) : [],
      notes: money ? [...of("credit_note"), ...of("debit_note")].sort(newest) : [],
    };
  }

  /** Draft invoice for a posted delivery. Item tax rate and HSN are copied in, so later item edits never change it. */
  @Post("invoices")
  @HttpCode(200)
  async createInvoice(@Req() request: RequestWithCookies, @Body() body: { record?: unknown }) {
    return this.write(request, DRAFT_ROLES, body?.record, async (client, user, r) => {
      const existing = await find(client, T, user.tenantId, "invoice", "id", r.id);
      if (existing) return existing;
      if (!isDate(r.date)) bad("Invoice date is required");
      const delivery = (await find(client, TABLES.sales, user.tenantId, "delivery", "id", r.deliveryId)) ?? bad("Delivery challan not found");
      if (delivery.status !== "posted") bad("Post the delivery challan first");
      const taken = await client.query(`SELECT number FROM ${T} WHERE tenant_id = $1 AND kind = 'invoice' AND payload->>'dcNumber' = $2 AND payload->>'status' <> 'cancelled'`, [user.tenantId, delivery.number]);
      if (taken.rowCount) throw new ConflictException(`${delivery.number} is already invoiced on ${taken.rows[0].number}`);
      const customer = (await find(client, TABLES.sales, user.tenantId, "customer", "id", delivery.customerId)) ?? bad("Customer not found");

      // Challans saved before lines were recorded can only be invoiced when the order has a single item.
      let source = delivery.lines as Json[] | undefined;
      if (!source?.length) {
        const order = await find(client, TABLES.sales, user.tenantId, "order", "number", delivery.soNumber);
        if (order?.lines?.length !== 1) bad("This challan has no item details and its order has several items");
        source = [{ ...order!.lines[0], qty: delivery.qty }];
      }
      const lines: Json[] = [];
      for (const [i, l] of source.entries()) {
        if (!isNum(l.qty) || l.qty <= 0 || !isNonNeg(l.rate) || !isNonNeg(l.discountPct) || l.discountPct > 100) bad("Invalid delivery lines");
        const item = (await find(client, TABLES.inventory, user.tenantId, "item", "id", l.itemId)) ?? bad("An item on this challan is not in the item master");
        lines.push({ id: `l${i + 1}`, itemId: l.itemId, qty: l.qty, rate: l.rate, discountPct: l.discountPct, gstRate: item.gstRate, hsn: item.hsn });
      }
      const terms = isNonNeg(customer.paymentTermsDays) ? customer.paymentTermsDays : 0;
      return insert(client, user, "invoice", `INV/${fy(r.date)}/`, {
        id: r.id, date: r.date, dueDate: new Date(Date.parse(r.date) + terms * 864e5).toISOString().slice(0, 10),
        customerId: delivery.customerId, soNumber: delivery.soNumber, dcNumber: delivery.number, vehicle: delivery.vehicle ?? "",
        status: "draft", irnStatus: "not_applicable", attempts: 0, paid: 0, credited: 0, lines,
        timeline: [event("Draft created", `From delivery ${delivery.number} · ${user.name}`, "neutral")],
      });
    });
  }

  @Post("invoices/:id/post")
  @HttpCode(200)
  async postInvoice(@Req() request: RequestWithCookies, @Param("id") id: string) {
    return this.write(request, FINANCE_ROLES, { id }, async (client, user) => {
      const inv = await find(client, T, user.tenantId, "invoice", "id", id);
      if (!inv) throw new NotFoundException("Invoice not found");
      if (inv.status !== "draft") throw new ConflictException("Only a draft invoice can be posted");
      const customer = await find(client, TABLES.sales, user.tenantId, "customer", "id", inv.customerId);
      const tenant = await client.query("SELECT payload->>'turnoverBand' AS band FROM platform_tenants WHERE id = $1", [user.tenantId]);
      // e-Invoicing covers B2B supplies by companies above ₹5 Cr turnover.
      const needsIrn = !!customer?.gstin && tenant.rows[0]?.band !== "Up to ₹5 Cr";
      const timeline = [...inv.timeline, event("Posted", `By ${user.name}`, "info")];
      if (needsIrn) timeline.push(event("IRN not generated", "No GST provider (GSP) is connected", "danger"));
      return update(client, user, "invoice", {
        ...inv, status: "posted", timeline,
        irnStatus: needsIrn ? "irn_failed" : "not_applicable",
        ...(needsIrn ? { lastError: "no GST provider (GSP) is connected yet" } : {}),
      });
    });
  }

  /** Customer receipt. Returns the receipt and the invoices it was allocated to. */
  @Post("receipts")
  @HttpCode(200)
  async receipt(@Req() request: RequestWithCookies, @Body() body: { record?: unknown }) {
    return this.write(request, FINANCE_ROLES, body?.record, async (client, user, r) => {
      const existing = await find(client, T, user.tenantId, "receipt", "id", r.id);
      if (existing) return { payment: existing, invoices: [] };
      const fields = moneyFields(r);
      const allocations = allocationsOf(r);
      if (!(await find(client, TABLES.sales, user.tenantId, "customer", "id", fields.partyId))) bad("Customer not found");
      if (fields.mode !== "Cash" && !fields.reference.trim()) bad("Enter the UTR / UPI / cheque reference");
      const open: Json[] = [];
      for (const a of allocations) {
        const inv = (await find(client, T, user.tenantId, "invoice", "number", a.doc)) ?? bad(`Invoice ${a.doc} not found`);
        if (inv.customerId !== fields.partyId) bad(`${a.doc} belongs to another customer`);
        if (inv.status !== "posted") bad(`${a.doc} is not posted`);
        if (a.amount - invoiceBalance(inv) > EPS) bad(`Allocation on ${a.doc} exceeds its balance ${inr(invoiceBalance(inv))}`);
        open.push(inv);
      }
      const payment = await insert(client, user, "receipt", `RCT/${fy(fields.date)}/`, { id: r.id, kind: "receipt", ...fields, allocations, status: "posted" });
      const invoices: Json[] = [];
      for (const [i, inv] of open.entries()) {
        const amount = allocations[i].amount;
        invoices.push(await update(client, user, "invoice", { ...inv, paid: r2(inv.paid + amount), timeline: [...inv.timeline, event("Payment received", `${payment.number} · ${inr(amount)}`, "success")] }));
      }
      return { payment, invoices };
    });
  }

  /** Vendor payment, optionally against posted purchase bills. Large payments wait for the owner. */
  @Post("payments")
  @HttpCode(200)
  async payment(@Req() request: RequestWithCookies, @Body() body: { record?: unknown }) {
    return this.write(request, FINANCE_ROLES, body?.record, async (client, user, r) => {
      const existing = await find(client, T, user.tenantId, "payment", "id", r.id);
      if (existing) return existing;
      const fields = moneyFields(r);
      const allocations = allocationsOf(r);
      if (!(await find(client, TABLES.purchase, user.tenantId, "vendor", "id", fields.partyId))) bad("Vendor not found");
      for (const a of allocations) {
        const bill = (await find(client, TABLES.purchase, user.tenantId, "bill", "number", a.doc)) ?? bad(`Purchase bill ${a.doc} not found`);
        if (bill.vendorId !== fields.partyId) bad(`${a.doc} belongs to another vendor`);
        if (bill.status !== "posted") bad(`${a.doc} is not posted`);
        let total = 0;
        for (const l of bill.lines as Json[]) {
          const item = await find(client, TABLES.inventory, user.tenantId, "item", "id", l.itemId);
          total += l.billQty * l.billRate * (1 + (item?.gstRate ?? 0) / 100);
        }
        // Payments waiting for approval count too, so a bill cannot be paid twice.
        const paid = await client.query(
          `SELECT COALESCE(SUM((a->>'amount')::numeric), 0)::float8 AS n FROM ${T}, jsonb_array_elements(payload->'allocations') a
           WHERE tenant_id = $1 AND kind = 'payment' AND a->>'doc' = $2`,
          [user.tenantId, a.doc],
        );
        const due = Math.max(0, r2(Math.round(total) - paid.rows[0].n));
        if (a.amount - due > EPS) bad(`Amount exceeds the ${inr(due)} due on ${a.doc}`);
      }
      return insert(client, user, "payment", `PAY/${fy(fields.date)}/`, {
        id: r.id, kind: "payment", ...fields, reference: fields.reference.trim() || "—", allocations,
        status: fields.amount > PAYMENT_APPROVAL_LIMIT ? "pending_approval" : "posted",
      });
    });
  }

  @Post("payments/:id/approve")
  @HttpCode(200)
  async approve(@Req() request: RequestWithCookies, @Param("id") id: string) {
    return this.write(request, ["owner"], { id }, async (client, user) => {
      const payment = await find(client, T, user.tenantId, "payment", "id", id);
      if (!payment) throw new NotFoundException("Payment not found");
      if (payment.status !== "pending_approval") throw new ConflictException("This payment is not waiting for approval");
      return update(client, user, "payment", { ...payment, status: "posted", approvedBy: user.name, approvedAt: nowIst() });
    });
  }

  /** Credit or debit note against a posted invoice. GST is worked out from the invoice's own rate. */
  @Post("notes")
  @HttpCode(200)
  async note(@Req() request: RequestWithCookies, @Body() body: { record?: unknown }) {
    return this.write(request, FINANCE_ROLES, body?.record, async (client, user, r) => {
      if (r.type !== "credit" && r.type !== "debit") bad("Invalid note type");
      const kind: Kind = r.type === "credit" ? "credit_note" : "debit_note";
      const existing = await find(client, T, user.tenantId, kind, "id", r.id);
      if (existing) return { note: existing, invoice: null };
      if (!isDate(r.date) || !(r.type === "credit" ? CREDIT_REASONS : DEBIT_REASONS).includes(r.reason)) bad("Date and reason are required");
      if (!isNum(r.taxable) || r2(r.taxable) <= 0) bad("Enter a note value greater than zero");
      const inv = (await find(client, T, user.tenantId, "invoice", "number", r.invoiceNumber)) ?? bad("Invoice not found");
      if (inv.status !== "posted") bad("Notes can only be raised on a posted invoice");
      const line = (inv.lines as Json[]).find((l) => l.id === (r.lineId ?? "l1")) ?? bad("Invoice line not found");
      const taxable = r2(r.taxable);
      const gst = r2((taxable * line.gstRate) / 100);
      const value = r2(taxable + gst);
      const notes = await client.query(`SELECT COALESCE(SUM((payload->>'taxable')::numeric), 0)::float8 AS n FROM ${T} WHERE tenant_id = $1 AND kind = $2 AND payload->>'invoiceNumber' = $3 AND payload->>'lineId' = $4`, [user.tenantId, kind, inv.number, line.id]);
      if (r.type === "credit" && r2(notes.rows[0].n + taxable) - lineAmount(line) > EPS) bad("Credit notes cannot exceed the invoiced value");
      const note = await insert(client, user, kind, `${r.type === "credit" ? "CN" : "DN"}/${fy(r.date)}/`, {
        id: r.id, type: r.type, date: r.date, partyId: inv.customerId, invoiceNumber: inv.number, lineId: line.id,
        reason: r.reason, taxable, gst, status: "posted", irnStatus: inv.irnStatus === "not_applicable" ? "not_applicable" : "irn_failed",
      });
      const invoice = await update(client, user, "invoice", {
        ...inv, credited: r2((inv.credited ?? 0) + (r.type === "credit" ? value : -value)),
        timeline: [...inv.timeline, event(r.type === "credit" ? "Credit note" : "Debit note", `${note.number} · ${inr(value)} · ${r.reason}`, "info")],
      });
      return { note, invoice };
    });
  }

  /** Runs one finance write: role checks, then a transaction holding the tenant's finance lock. */
  private async write<R>(request: RequestWithCookies, roles: string[], record: unknown, run: (client: PoolClient, user: TenantUserIdentity, r: Json) => Promise<R>) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    const r = checkWrite(user, roles, String((record as Json | undefined)?.id ?? ""), record) as Json;
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${T}:${user.tenantId}`]);
      const result = await run(client, user, r);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
