import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";
import { getAi, inr, type Json, listAi, nowIst, putAi, todayIst, withAiLock } from "./ai-records";
import type { Database } from "./database";
import { channels, mobile, openInvoices, queueMessage, reminderText } from "./messages.service";
import type { TenantUserIdentity } from "./tenant-guard";
import { PURCHASE_KINDS } from "./tenant-purchase.controller";
import { saveRecord, TABLES } from "./tenant-records";

/*
 * The automations. They follow fixed rules on the company's own records, so they need no AI key.
 * Each finding becomes a task; nothing is posted, paid or sent until a person approves it. The one
 * exception is a purchase requisition, which a company may choose to have raised without asking.
 */

export type Engine = "reorder" | "bill_match" | "invoice_reminder" | "late_orders";
export const ENGINES: Engine[] = ["reorder", "bill_match", "invoice_reminder", "late_orders"];
const DAY = 864e5;
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const short = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
/** Same limits the purchase bill screen uses (TOLERANCE in web/src/lib/store/purchase.ts). */
const TOLERANCE = { qtyPct: 2, ratePct: 1 };

async function records(db: Pool | PoolClient, table: string, tenantId: string, kind: string): Promise<Json[]> {
  return (await db.query(`SELECT payload FROM ${table} WHERE tenant_id = $1 AND kind = $2`, [tenantId, kind])).rows.map((r) => r.payload);
}
const nameIn = (list: Json[], id: string) => list.find((x) => x.id === id)?.name ?? "Unknown";

/** Free stock per item: usable stock less what confirmed orders still need. */
export async function freeStock(db: Pool | PoolClient, tenantId: string) {
  const [stock, orders] = await Promise.all([
    db.query(
      `SELECT m.payload->>'itemId' AS item, SUM((m.payload->>'qty')::float8) AS qty FROM ${TABLES.inventory} m
       JOIN ${TABLES.inventory} w ON w.tenant_id = m.tenant_id AND w.kind = 'warehouse' AND w.id = m.payload->>'warehouseId' AND w.payload->>'type' IN ('stores', 'wip')
       WHERE m.tenant_id = $1 AND m.kind = 'movement' GROUP BY 1`, [tenantId]),
    records(db, TABLES.sales, tenantId, "order"),
  ]);
  const free = new Map<string, number>(stock.rows.map((r) => [r.item, r.qty]));
  for (const o of orders.filter((x) => ["confirmed", "partially_delivered"].includes(x.status)))
    for (const l of o.lines) free.set(l.itemId, (free.get(l.itemId) ?? 0) - Math.max(0, l.qty - (l.delivered ?? 0)));
  return free;
}

type Finding = Omit<Json, "status">;

async function findReorder(db: PoolClient, tenantId: string): Promise<Finding[]> {
  const [items, prs, pos, vendors, free, tasks] = await Promise.all([
    records(db, TABLES.inventory, tenantId, "item"), records(db, TABLES.purchase, tenantId, "requisition"), records(db, TABLES.purchase, tenantId, "order"), records(db, TABLES.purchase, tenantId, "vendor"), freeStock(db, tenantId), listAi(db, tenantId, "task"),
  ]);
  const today = todayIst();
  return items.filter((i) => i.reorderLevel > 0 && i.type !== "fg" && i.type !== "wip").flatMap((i) => {
    const have = free.get(i.id) ?? 0;
    const coming = pos.filter((o) => ["pending_approval", "approved", "partially_received"].includes(o.status)).flatMap((o) => o.lines as Json[]).filter((l) => l.itemId === i.id).reduce((a, l) => a + Math.max(0, l.qty - l.received), 0)
      + prs.filter((p) => p.itemId === i.id && p.status === "open").reduce((a, p) => a + p.qty, 0);
    if (have + coming >= i.reorderLevel) return [];
    if (tasks.some((t) => t.kind === "purchase_requisition" && t.data?.itemId === i.id && t.status === "pending_approval")) return [];
    const last = pos.filter((o) => o.status !== "cancelled" && (o.lines as Json[]).some((l) => l.itemId === i.id)).sort((a, b) => String(b.date).localeCompare(a.date))[0];
    const vendorId = last?.vendorId as string | undefined;
    const rate = (last?.lines as Json[] | undefined)?.find((l) => l.itemId === i.id)?.rate ?? i.standardCost;
    const qty = Math.ceil(Math.max(i.reorderQty || 0, i.reorderLevel - have - coming));
    return [{
      id: `tk_re_${short(`${i.id}|${today}`)}`, kind: "purchase_requisition", title: `Requisition: ${i.name} · ${qty} ${i.uom}`,
      detail: `Free stock ${Math.round(have * 100) / 100} ${i.uom}, reorder level ${i.reorderLevel}.`, amount: Math.round(qty * rate), docRef: i.code, href: `/inventory/items/${i.id}`, confidence: vendorId ? 95 : 60,
      reasoning: [`Free stock (after confirmed orders): ${Math.round(have * 100) / 100} ${i.uom}`, `Already on order or requested: ${coming} ${i.uom}`, vendorId ? `Vendor from last order ${last.number}: ${nameIn(vendors, vendorId)} at ₹${rate}` : "No earlier purchase order for this item, so a vendor must be chosen by hand"],
      data: { itemId: i.id, qty, vendorId: vendorId ?? "" },
    }];
  });
}

async function findBills(db: PoolClient, tenantId: string): Promise<Finding[]> {
  const [bills, vendors, items] = await Promise.all([records(db, TABLES.purchase, tenantId, "bill"), records(db, TABLES.purchase, tenantId, "vendor"), records(db, TABLES.inventory, tenantId, "item")]);
  return bills.filter((b) => ["draft", "matched", "mismatch"].includes(b.status)).map((b) => {
    const problems = (b.lines as Json[]).flatMap((l) => {
      const out: string[] = [];
      if (Math.abs(l.billQty - l.grnQty) > (l.grnQty * TOLERANCE.qtyPct) / 100) out.push(`${nameIn(items, l.itemId)}: billed ${l.billQty}, received ${l.grnQty}`);
      if (Math.abs(l.billRate - l.poRate) > (l.poRate * TOLERANCE.ratePct) / 100) out.push(`${nameIn(items, l.itemId)}: billed at ₹${l.billRate}, ordered at ₹${l.poRate}`);
      return out;
    });
    const amount = Math.round((b.lines as Json[]).reduce((a, l) => a + l.billQty * l.billRate, 0));
    return {
      id: `tk_bill_${short(`${b.id}|${JSON.stringify(b.lines)}`)}`, kind: "bill_match", title: `${problems.length ? "Bill does not match" : "Bill matches"}: ${nameIn(vendors, b.vendorId)} · ${b.vendorBillNo || b.number}`,
      detail: problems.length ? `${problems.length} difference(s) from the order or receipt. Check with the vendor before posting.` : "Quantity and rate agree with the order and the receipt. Approve to post it.",
      amount, docRef: b.number, href: `/purchase/bills/${b.id}`, confidence: problems.length ? 60 : 98,
      reasoning: problems.length ? problems : [`Every line is within ${TOLERANCE.qtyPct}% on quantity and ${TOLERANCE.ratePct}% on rate`],
      data: { billId: b.id, matched: !problems.length },
    };
  });
}

async function findReminders(db: PoolClient, tenantId: string): Promise<Finding[]> {
  const [invoices, customers] = await Promise.all([records(db, TABLES.finance, tenantId, "invoice"), records(db, TABLES.sales, tenantId, "customer")]);
  const today = todayIst();
  const week = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
  return customers.flatMap((c) => {
    const late = openInvoices(invoices.filter((i) => i.customerId === c.id)).filter((i) => i.dueDate < today).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    if (!late.length) return [];
    const total = late.reduce((a, i) => a + i.balance, 0);
    return [{
      id: `tk_inv_${short(`${c.id}|${week}`)}`, kind: "reminder", title: `Remind ${c.name} · ${inr(total)} overdue`, detail: `${late.length} invoice(s), oldest ${between(late[0].dueDate, today)} days late. Approve to send a WhatsApp reminder.`,
      amount: Math.round(total), docRef: late[0].number, href: "/finance/ageing", confidence: mobile(c.phone) ? 95 : 40,
      reasoning: [...late.slice(0, 5).map((i) => `${i.number}: ${inr(i.balance)}, due ${i.dueDate}`), ...(mobile(c.phone) ? [] : ["This customer has no valid mobile number"])], data: { customerId: c.id },
    }];
  });
}

async function findLate(db: PoolClient, tenantId: string): Promise<Finding[]> {
  const [orders, customers] = await Promise.all([records(db, TABLES.sales, tenantId, "order"), records(db, TABLES.sales, tenantId, "customer")]);
  const today = todayIst();
  return orders.filter((o) => ["confirmed", "partially_delivered"].includes(o.status) && between(today, o.deliveryDate) <= 2).map((o) => {
    const left = (o.lines as Json[]).reduce((a, l) => a + Math.max(0, l.qty - (l.delivered ?? 0)), 0);
    const days = between(today, o.deliveryDate);
    return {
      id: `tk_late_${short(`${o.id}|${o.deliveryDate}|${days < 0}`)}`, kind: "order_update", title: `${o.number} · ${days < 0 ? `${-days} day(s) late` : days === 0 ? "due today" : `due in ${days} day(s)`} · ${nameIn(customers, o.customerId)}`,
      detail: `${left} still to deliver. Approve to mark this as being handled.`, docRef: o.number, href: `/sales/orders/${o.id}`, confidence: 100, reasoning: [`Promised for ${o.deliveryDate}`, `Quantity still to deliver: ${left}`], data: { orderId: o.id },
    };
  });
}
const FIND: Record<Engine, (db: PoolClient, tenantId: string) => Promise<Finding[]>> = { reorder: findReorder, bill_match: findBills, invoice_reminder: findReminders, late_orders: findLate };

async function raiseRequisition(database: Database, user: TenantUserIdentity, task: Json) {
  if (!task.data.vendorId) throw new BadRequestException("Choose a vendor: raise this requisition from Purchase → Requisitions");
  const today = todayIst();
  // The id comes from the task, so approving twice can never raise two.
  return saveRecord(database, TABLES.purchase, user, PURCHASE_KINDS, "requisition", `pr_${task.id}`.slice(0, 64), {
    date: today, itemId: task.data.itemId, qty: task.data.qty, requiredBy: addDays(today, 7), source: "reorder", sourceRef: "AI stock reorder", vendorId: task.data.vendorId, requestedBy: user.name, status: "open",
  });
}

/** Carry out an approved task. Throws, leaving the task waiting, if it cannot be done. */
export async function carryOut(database: Database, user: TenantUserIdentity, task: Json, company: string): Promise<Partial<Json>> {
  if (task.kind === "purchase_requisition") {
    const pr = await raiseRequisition(database, user, task);
    return { docRef: String((pr as Json).number), href: "/purchase/requisitions" };
  }
  if (task.kind === "bill_match") {
    const r = await database.pool.query(`SELECT payload FROM ${TABLES.purchase} WHERE tenant_id = $1 AND kind = 'bill' AND id = $2`, [user.tenantId, task.data.billId]);
    const bill = r.rows[0]?.payload as Json | undefined;
    if (!bill) throw new BadRequestException("This bill no longer exists");
    if (!task.data.matched) throw new BadRequestException("This bill does not match. Open it to correct it or send it for approval.");
    if (bill.status === "posted") return {};
    if (`tk_bill_${short(`${bill.id}|${JSON.stringify(bill.lines)}`)}` !== task.id) throw new BadRequestException("The bill has changed since it was checked. Run the automation again.");
    await saveRecord(database, TABLES.purchase, user, PURCHASE_KINDS, "bill", bill.id, { ...bill, status: "posted", activities: [{ id: `a${Date.now()}`, at: nowIst(), user: user.name, kind: "posted", text: "Posted after an automatic 3-way match" }, ...(bill.activities ?? [])] });
    return {};
  }
  if (task.kind === "reminder") {
    if (!channels().whatsapp) throw new BadRequestException("WhatsApp is not set up on the server yet. Use Finance → Receivables to send it from your own phone.");
    const c = (await database.pool.query(`SELECT payload FROM ${TABLES.sales} WHERE tenant_id = $1 AND kind = 'customer' AND id = $2`, [user.tenantId, task.data.customerId])).rows[0]?.payload;
    const to = mobile(c?.phone);
    if (!to) throw new BadRequestException("This customer has no valid mobile number");
    const invoices = await database.pool.query(`SELECT payload FROM ${TABLES.finance} WHERE tenant_id = $1 AND kind = 'invoice' AND payload->>'customerId' = $2`, [user.tenantId, c.id]);
    const open = openInvoices(invoices.rows.map((x) => x.payload)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    if (!open.length) throw new BadRequestException("This customer has paid everything");
    await queueMessage(database.pool as unknown as PoolClient, { tenantId: user.tenantId, channel: "whatsapp", recipient: to, subject: "Payment reminder", body: reminderText(company, c.name, open, todayIst()), dedupe: `manual:${c.id}:${todayIst()}:whatsapp`, by: user.name });
  }
  return {};
}

/** Look for work and add a task for each new finding. Returns how many were added. */
export async function runAutomation(database: Database, tenant: { id: string; status: string; features: string[] }, automationId: string): Promise<{ found: number; added: number }> {
  const auto: Json[] = [];
  const result = await withAiLock(database.pool, tenant.id, async (client) => {
    const a = await getAi(client, tenant.id, "automation", automationId, true);
    if (!a || !ENGINES.includes(a.engine)) throw new BadRequestException("This automation is not available yet");
    const found = await FIND[a.engine as Engine](client, tenant.id);
    let added = 0;
    for (const f of found) {
      if (await getAi(client, tenant.id, "task", f.id)) continue;
      const task: Json = { ...f, agentId: a.agentId, automationId: a.id, createdAt: nowIst(), status: "pending_approval" };
      await putAi(client, tenant.id, "task", task);
      added++;
      if (a.engine === "reorder" && f.data.vendorId && (a.approval === "none" || (a.approval === "above_threshold" && f.amount <= (a.threshold ?? 0)))) auto.push(task);
    }
    const today = todayIst();
    await putAi(client, tenant.id, "automation", { ...a, lastRunAt: nowIst(), runsToday: String(a.lastRunAt ?? "").startsWith(today) ? (a.runsToday ?? 0) + 1 : 1, runsWeek: (a.runsWeek ?? 0) + 1, successRate: 100 });
    return { found: found.length, added };
  });
  // Outside the lock: these write to the purchase module.
  for (const task of auto) {
    const robot = { userId: null as unknown as string, name: "AI stock reorder", role: "owner", tenantId: tenant.id, tenantStatus: tenant.status, features: tenant.features };
    const done = await carryOut(database, robot, task, "").then((d) => ({ ...task, ...d, status: "done", decidedBy: "Automatic", decidedAt: nowIst() }), (e) => ({ ...task, reasoning: [...task.reasoning, `Could not raise it automatically: ${e instanceof Error ? e.message : e}`] }));
    await putAi(database.pool, tenant.id, "task", done);
  }
  return result;
}
