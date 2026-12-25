"use client";

import { useMemo } from "react";
import { toast } from "sonner";
import { type ApprovalDoc, type ApprovalFacts, mayApprove, reasonFor, triggeredRules } from "@/lib/approvals";
import { itemById, partyById, whById } from "@/lib/data/masters";
import type { RoleKey } from "@/lib/store/app";
import type { ApprovalRequest, ApprovalType } from "@/lib/store/approvals";
import { useFinance } from "@/lib/store/finance";
import { useInventory } from "@/lib/store/inventory";
import { billTotals, poTotals, usePurchase } from "@/lib/store/purchase";
import { soTotals, useSales } from "@/lib/store/sales";
import { type ApprovalRule, useSettings } from "@/lib/store/settings";
import { formatDate, formatNum } from "@/lib/utils";

/*
 * The approvals inbox for a signed-in company: every document that is waiting, read from the modules
 * themselves, so there is no second list to fall out of step.
 */

type Kind = "po" | "so" | "bill" | "adjustment" | "count" | "payment";
const key = (kind: Kind, id: string) => `${kind}:${id}`;
type WithLog = { activities?: { at: string; user: string; text: string }[] };
const raised = (d: WithLog, date: string) => {
  const a = d.activities?.find((x) => /approval/i.test(x.text)) ?? d.activities?.at(-1);
  return { requestedBy: a?.user ?? "—", requestedAt: a?.at ?? `${date}T00:00:00` };
};

function facts(kind: Kind, id: string): [ApprovalDoc, ApprovalFacts] | null {
  if (kind === "po") {
    const o = usePurchase.getState().orders.find((x) => x.id === id);
    return o ? ["Purchase order", { amount: poTotals(o).total }] : null;
  }
  if (kind === "payment") {
    const p = useFinance.getState().payments.find((x) => x.id === id);
    return p ? ["Vendor payment", { amount: p.amount }] : null;
  }
  if (kind === "so") {
    const o = useSales.getState().orders.find((x) => x.id === id);
    if (!o) return null;
    const t = soTotals(o);
    const c = partyById(o.customerId);
    return ["Sales order", { amount: t.taxable, discountPct: Math.max(0, ...o.lines.map((l) => l.discountPct)), overCredit: !!c.creditLimit && c.outstanding + t.total > c.creditLimit }];
  }
  if (kind === "adjustment") return ["Stock adjustment", { amount: Infinity }];
  if (kind === "count") return ["Stock count variance", { amount: Infinity }];
  return null; // purchase bills held for a match difference: any approver
}
const triggeredFor = (rules: ApprovalRule[], r: ApprovalRequest) => {
  const [kind, id] = r.id.split(":") as [Kind, string];
  const f = facts(kind, id);
  return f ? triggeredRules(rules, ...f) : [];
};
export const canDecide = (r: ApprovalRequest, role: RoleKey) => mayApprove(role, triggeredFor(useSettings.getState().rules, r));

export function useLiveApprovals(): ApprovalRequest[] {
  const pos = usePurchase((s) => s.orders);
  const bills = usePurchase((s) => s.bills);
  const sos = useSales((s) => s.orders);
  const adjustments = useInventory((s) => s.adjustments);
  const counts = useInventory((s) => s.counts);
  const payments = useFinance((s) => s.payments);
  const rules = useSettings((s) => s.rules);
  return useMemo(() => {
    const out: ApprovalRequest[] = [];
    const add = (kind: Kind, id: string, type: ApprovalType, r: Omit<ApprovalRequest, "id" | "type" | "status" | "rule">, fallback: string) => {
      const req = { ...r, id: key(kind, id), type, status: "pending" as const, rule: fallback };
      out.push({ ...req, rule: triggeredFor(rules, req).map(reasonFor).join(" · ") || fallback });
    };
    pos.filter((o) => o.status === "pending_approval").forEach((o) => add("po", o.id, "purchase_order", {
      document: o.number, href: `/purchase/orders/${o.id}`, party: partyById(o.vendorId).name, amount: poTotals(o).total, ...raised(o, o.date),
      details: [{ label: "Items", value: o.lines.map((l) => `${itemById(l.itemId)?.name ?? "Item"} × ${formatNum(l.qty)}`).join(", ") }, { label: "Expected", value: formatDate(o.expectedDate) }],
    }, "Sent for approval"));
    bills.filter((b) => b.status === "pending_approval").forEach((b) => add("bill", b.id, "payment", {
      document: b.number, href: `/purchase/bills/${b.id}`, party: partyById(b.vendorId).name, amount: billTotals(b).total, ...raised(b, b.date),
      details: [{ label: "Vendor bill", value: b.vendorBillNo || "—" }, { label: "Due", value: formatDate(b.dueDate) }],
    }, "Bill does not match the order or receipt"));
    sos.filter((o) => o.status === "pending_approval").forEach((o) => add("so", o.id, "credit_override", {
      document: o.number, href: `/sales/orders/${o.id}`, party: partyById(o.customerId).name, amount: soTotals(o).total, ...raised(o, o.date),
      details: [{ label: "Items", value: o.lines.map((l) => `${itemById(l.itemId)?.name ?? "Item"} × ${formatNum(l.qty)}`).join(", ") }, { label: "Delivery", value: formatDate(o.deliveryDate) }],
    }, "Credit limit or discount"));
    adjustments.filter((a) => a.status === "pending_approval").forEach((a) => add("adjustment", a.id, "stock_adjustment", {
      document: a.number, href: "/inventory/adjustments", party: itemById(a.itemId)?.name ?? "Item", amount: Math.abs(a.qty) * (a.rate ?? (itemById(a.itemId)?.avgCost || itemById(a.itemId)?.standardCost || 0)),
      requestedBy: a.by, requestedAt: `${a.date}T00:00:00`,
      details: [{ label: "Quantity", value: `${a.qty > 0 ? "+" : ""}${formatNum(a.qty)}` }, { label: "Warehouse", value: whById(a.fromWh)?.name ?? a.fromWh }, { label: "Reason", value: [a.reason, a.note].filter(Boolean).join(" · ") }],
    }, "Stock adjustments need approval"));
    counts.filter((c) => c.status === "submitted").forEach((c) => {
      const amount = c.lines.reduce((a, l) => a + Math.abs((l.counted ?? l.system) - l.system) * (itemById(l.itemId)?.avgCost || itemById(l.itemId)?.standardCost || 0), 0);
      if (!triggeredRules(rules, "Stock count variance", { amount }).length) return;
      add("count", c.id, "stock_adjustment", {
        document: c.number, href: `/inventory/counts/${c.id}`, party: whById(c.warehouseId)?.name ?? "Stock count", amount, requestedBy: c.countedBy, requestedAt: `${c.date}T00:00:00`,
        details: [{ label: "Lines", value: String(c.lines.length) }],
      }, "Count variance");
    });
    payments.filter((p) => p.status === "pending_approval").forEach((p) => add("payment", p.id, "payment", {
      document: p.number, href: "/finance/payments", party: partyById(p.partyId).name, amount: p.amount, requestedBy: "Accounts", requestedAt: `${p.date}T00:00:00`,
      details: [{ label: "Mode", value: p.mode }, { label: "Against", value: p.allocations.map((a) => a.doc).join(", ") || "On account" }],
    }, "Vendor payment"));
    return out.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }, [pos, bills, sos, adjustments, counts, payments, rules]);
}

/** Each module saves the decision; if the server refuses, that module shows why and reloads. */
export function decideLive(r: ApprovalRequest, approve: boolean, user: string, comment: string) {
  const [kind, id] = r.id.split(":") as [Kind, string];
  const text = `${approve ? "Approved" : "Rejected"}${comment ? ` — ${comment}` : ""}`;
  if (kind === "po") usePurchase.getState().setPOStatus(id, approve ? "approved" : "draft", user, text, approve ? "approved" : "status");
  else if (kind === "bill") usePurchase.getState().billAction(id, approve ? "posted" : "mismatch", user, text, approve ? "approved" : "status");
  else if (kind === "so") useSales.getState().setStatus(id, approve ? "confirmed" : "draft", user, text, approve ? "approved" : "status");
  else if (kind === "adjustment") useInventory.getState().decideAdjustment(id, approve, user);
  else if (kind === "count") useInventory.getState().setCountStatus(id, approve ? "approved" : "counting");
  else if (approve) void useFinance.getState().approvePayment(id).catch((e) => toast.error(e instanceof Error ? e.message : "Could not approve the payment"));
  else toast.error("A payment cannot be rejected here yet. Leave it waiting, or approve it.");
}
