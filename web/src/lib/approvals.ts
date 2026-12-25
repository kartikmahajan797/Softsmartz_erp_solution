import { type RoleKey, ROLES } from "@/lib/store/app";
import { type ApprovalRule, useSettings } from "@/lib/store/settings";
import { formatINR } from "@/lib/utils";

/*
 * Approval rules in the app: whether a document must wait, and why. The server makes the same check
 * (api/src/tenant-approvals.ts) before it releases a document, so keep the two in step.
 */

export type ApprovalDoc = "Purchase order" | "Sales order" | "Vendor payment" | "Stock adjustment" | "Stock count variance";
export interface ApprovalFacts { amount?: number; discountPct?: number; overCredit?: boolean }

const names = (doc: ApprovalDoc) => (doc === "Sales order" ? ["Sales order", "Sales order / quotation"] : [doc as string]);

export function triggeredRules(rules: ApprovalRule[], doc: ApprovalDoc, f: ApprovalFacts) {
  return rules.filter((r) => r.active && names(doc).includes(r.docType) && (
    r.condition === "any" ||
    (r.condition === "amount_gt" && (f.amount ?? 0) > r.threshold) ||
    (r.condition === "discount_gt" && (f.discountPct ?? 0) > r.threshold) ||
    (r.condition === "credit_exceeded" && !!f.overCredit)
  ));
}

export function reasonFor(r: ApprovalRule) {
  if (r.condition === "amount_gt") return `Amount is above ${formatINR(r.threshold)}`;
  if (r.condition === "discount_gt") return `Discount is above ${r.threshold}%`;
  if (r.condition === "credit_exceeded") return "Customer credit limit exceeded";
  return `Every ${r.docType.toLowerCase()} needs approval`;
}

/** Whether this role may release a document that triggered these rules. */
export const mayApprove = (role: RoleKey, triggered: ApprovalRule[]) => role === "owner" || (triggered.length ? triggered.every((r) => r.approver === role) : ROLES[role].approves);

export function useApproval(doc: ApprovalDoc, f: ApprovalFacts) {
  const rules = useSettings((s) => s.rules);
  const triggered = triggeredRules(rules, doc, f);
  return { triggered, needed: triggered.length > 0, reason: triggered.map(reasonFor).join(" · "), approver: triggered[0] ? ROLES[triggered[0].approver].label : ROLES.owner.label };
}
