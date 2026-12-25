import { ForbiddenException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { TenantUserIdentity } from "./tenant-guard";

/*
 * Approval rules (FR-PL-04). The app decides when to ask for approval; this is the check that a
 * document covered by a rule is only released by someone allowed to approve it.
 */

export interface ApprovalRule {
  id: string;
  docType: string;
  condition: "amount_gt" | "discount_gt" | "credit_exceeded" | "any";
  threshold: number;
  approver: string;
  creatorCannotApprove: boolean;
  active: boolean;
}

/** Used until a company saves its own rules. Keep in step with the rules in web/src/lib/store/settings.ts. */
export const DEFAULT_RULES: ApprovalRule[] = [
  { id: "r1", docType: "Purchase order", condition: "amount_gt", threshold: 200000, approver: "owner", creatorCannotApprove: true, active: true },
  { id: "r2", docType: "Sales order", condition: "credit_exceeded", threshold: 0, approver: "owner", creatorCannotApprove: true, active: true },
  { id: "r3", docType: "Sales order / quotation", condition: "discount_gt", threshold: 5, approver: "owner", creatorCannotApprove: true, active: true },
  { id: "r4", docType: "Stock adjustment", condition: "any", threshold: 0, approver: "production", creatorCannotApprove: true, active: true },
  { id: "r5", docType: "Vendor payment", condition: "amount_gt", threshold: 100000, approver: "owner", creatorCannotApprove: true, active: true },
  { id: "r6", docType: "Stock count variance", condition: "amount_gt", threshold: 5000, approver: "production", creatorCannotApprove: false, active: true },
];

export async function loadRules(client: Pick<PoolClient, "query">, tenantId: string): Promise<ApprovalRule[]> {
  const r = await client.query("SELECT payload FROM tenant_settings WHERE tenant_id = $1 AND key = 'approval_rules'", [tenantId]);
  return (r.rows[0]?.payload?.rules as ApprovalRule[] | undefined) ?? DEFAULT_RULES;
}

export interface ApprovalFacts { amount?: number; discountPct?: number; overCredit?: boolean }

/** Active rules for a document type that these facts trigger. */
export function matchingRules(rules: ApprovalRule[], docTypes: string[], f: ApprovalFacts) {
  return rules.filter((r) => r.active && docTypes.includes(r.docType) && (
    r.condition === "any" ||
    (r.condition === "amount_gt" && (f.amount ?? 0) > r.threshold) ||
    (r.condition === "discount_gt" && (f.discountPct ?? 0) > r.threshold) ||
    (r.condition === "credit_exceeded" && !!f.overCredit)
  ));
}

/** Throws unless the user may release a document that matched these rules. The owner may approve anything. */
export async function requireApprover(client: PoolClient, user: TenantUserIdentity, rules: ApprovalRule[], createdBy: string | null) {
  for (const rule of rules) {
    if (user.role !== rule.approver && user.role !== "owner") {
      throw new ForbiddenException(`${rule.docType} needs approval by the ${rule.approver === "production" ? "production head" : rule.approver}`);
    }
    if (rule.creatorCannotApprove && createdBy === user.userId) {
      // A company with a single approver would otherwise be stuck.
      const others = await client.query("SELECT 1 FROM tenant_users WHERE tenant_id = $1 AND status = 'active' AND id <> $2 AND role IN ($3, 'owner') LIMIT 1", [user.tenantId, user.userId, rule.approver]);
      if (others.rowCount) throw new ForbiddenException("You raised this document, so another approver must decide");
    }
  }
}

type Rec = Record<string, any>;
const listOf = (v: unknown): Rec[] => (Array.isArray(v) ? v : []);

async function itemsById(client: PoolClient, tenantId: string, ids: string[]) {
  const r = await client.query("SELECT id, payload FROM tenant_inventory_records WHERE tenant_id = $1 AND kind = 'item' AND id = ANY($2::text[])", [tenantId, ids]);
  return new Map<string, Rec>(r.rows.map((x) => [x.id, x.payload]));
}

const orderNet = (o: Rec, left: (l: Rec) => number) => listOf(o.lines).reduce((a, l) => a + left(l) * l.rate * (1 - (l.discountPct ?? 0) / 100), 0);

/** Unpaid invoices plus this and other open orders not yet invoiced, against the customer's limit. */
async function overCredit(client: PoolClient, tenantId: string, order: Rec, id: string) {
  const c = await client.query("SELECT (payload->>'creditLimit')::float8 AS lim FROM tenant_sales_records WHERE tenant_id = $1 AND kind = 'customer' AND id = $2", [tenantId, order.customerId]);
  const limit = c.rows[0]?.lim;
  if (!limit) return false;
  const invoices = await client.query("SELECT payload FROM tenant_finance_records WHERE tenant_id = $1 AND kind = 'invoice' AND payload->>'customerId' = $2 AND payload->>'status' = 'posted'", [tenantId, order.customerId]);
  const due = invoices.rows.reduce((a, { payload: i }) => {
    const total = listOf(i.lines).reduce((x, l) => x + l.qty * l.rate * (1 - l.discountPct / 100) * (1 + l.gstRate / 100), 0);
    return a + Math.max(0, total - i.paid - (i.credited ?? 0));
  }, 0);
  const orders = await client.query(
    `SELECT payload FROM tenant_sales_records WHERE tenant_id = $1 AND kind = 'order' AND id <> $3 AND payload->>'customerId' = $2
     AND payload->>'status' IN ('confirmed', 'partially_delivered', 'delivered')`, [tenantId, order.customerId, id]);
  const open = [...orders.rows.map((r) => r.payload as Rec), order].reduce((a, o) => a + orderNet(o, (l) => Math.max(0, l.qty - (l.invoiced ?? 0))), 0);
  return due + open > limit;
}

/** Called before a record is saved: checks a change that releases a document covered by a rule. */
export async function checkRelease(client: PoolClient, user: TenantUserIdentity, table: string, kind: string, id: string, before: Rec | undefined, after: Rec, createdBy: string | null) {
  const becomes = (status: string[]) => status.includes(after.status) && !status.includes(before?.status);
  let docTypes: string[] = [];
  let facts: ApprovalFacts = {};
  if (table === "tenant_purchase_records" && kind === "order" && becomes(["approved", "partially_received", "received"])) {
    const items = await itemsById(client, user.tenantId, listOf(after.lines).map((l) => l.itemId));
    docTypes = ["Purchase order"];
    facts = { amount: listOf(after.lines).reduce((a, l) => a + l.qty * l.rate * (1 + (items.get(l.itemId)?.gstRate ?? 0) / 100), 0) };
  } else if (table === "tenant_sales_records" && kind === "order" && becomes(["confirmed", "partially_delivered", "delivered"])) {
    docTypes = ["Sales order", "Sales order / quotation"];
    facts = {
      amount: orderNet(after, (l) => l.qty),
      discountPct: Math.max(0, ...listOf(after.lines).map((l) => l.discountPct ?? 0)),
      overCredit: await overCredit(client, user.tenantId, after, id),
    };
  } else if (table === "tenant_inventory_records" && kind === "adjustment" && becomes(["posted"])) {
    const items = await itemsById(client, user.tenantId, [after.itemId]);
    docTypes = ["Stock adjustment"];
    facts = { amount: Math.abs(after.qty) * (items.get(after.itemId)?.standardCost ?? 0) };
  } else if (table === "tenant_inventory_records" && kind === "count" && becomes(["approved", "posted"]) && before?.status !== "approved") {
    const items = await itemsById(client, user.tenantId, listOf(after.lines).map((l) => l.itemId));
    docTypes = ["Stock count variance"];
    facts = { amount: listOf(after.lines).reduce((a, l) => a + Math.abs((l.counted ?? l.system) - l.system) * (items.get(l.itemId)?.standardCost ?? 0), 0) };
  } else return;
  await requireApprover(client, user, matchingRules(await loadRules(client, user.tenantId), docTypes, facts), createdBy);
}
