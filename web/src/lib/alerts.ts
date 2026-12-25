"use client";

import { useMemo } from "react";
import { partyById } from "@/lib/data/masters";
import { useRole } from "@/lib/store/app";
import { isOverdue, useFinance } from "@/lib/store/finance";
import { useInventory } from "@/lib/store/inventory";
import { challanState, useJobwork } from "@/lib/store/jobwork";
import { useMfg } from "@/lib/store/manufacturing";
import { useSales } from "@/lib/store/sales";
import { daysBetween, formatNum, TODAY } from "@/lib/utils";

/* Things that need attention now, worked out from the company's own records each time they change. */

/** Days before the job-work return limit (1 year for inputs, 3 for capital goods) when warnings start. */
export const JOBWORK_WARN_DAYS = 60;

export interface Alert { id: string; tone: "warning" | "danger"; title: string; body: string; href: string }

export function useAlerts(): Alert[] {
  const modules = useRole().modules;
  const items = useInventory((s) => s.items);
  const challans = useJobwork((s) => s.challans);
  const orders = useSales((s) => s.orders);
  const invoices = useFinance((s) => s.invoices);
  const wcs = useMfg((s) => s.wcs);
  return useMemo(() => {
    const has = (m: string) => modules.includes(m);
    const out: Alert[] = [];
    if (has("jobwork")) challans.filter((c) => c.status === "issued" || c.status === "partially_returned").forEach((c) => {
      const { pending, days } = challanState(c);
      if (pending <= 0 || days > JOBWORK_WARN_DAYS) return;
      out.push({ id: `jw:${c.id}:${days < 0 ? "late" : days <= 15 ? "15" : "60"}`, tone: days <= 15 ? "danger" : "warning", title: days < 0 ? `Challan ${c.number} is past its return limit` : `Challan ${c.number}: ${days} days to return limit`, body: `${partyById(c.jobWorkerId).name} · ${formatNum(pending)} still to come back`, href: `/jobwork/challans/${c.id}` });
    });
    if (has("inventory")) items.filter((i) => i.reorderLevel > 0 && i.onHand - i.reserved < i.reorderLevel).forEach((i) => {
      const free = i.onHand - i.reserved;
      out.push({ id: `low:${i.id}:${free < 0 ? "short" : "low"}`, tone: free < 0 ? "danger" : "warning", title: `${i.name} is ${free < 0 ? "short" : "below reorder level"}`, body: `${formatNum(free)} ${i.uom} free · reorder at ${formatNum(i.reorderLevel)}`, href: `/inventory/items/${i.id}` });
    });
    if (has("manufacturing")) wcs.filter((w) => w.status === "down").forEach((w) => out.push({ id: `down:${w.id}`, tone: "danger", title: `${w.name} is down`, body: w.downReason ?? "", href: "/manufacturing/work-centres" }));
    if (has("sales")) {
      const late = orders.filter((o) => ["confirmed", "partially_delivered"].includes(o.status) && daysBetween(TODAY, o.deliveryDate) < 0);
      if (late.length) out.push({ id: `late:${late.map((o) => o.id).sort().join()}`, tone: "danger", title: `${late.length} sales order${late.length > 1 ? "s" : ""} past the delivery date`, body: late.slice(0, 3).map((o) => o.number).join(", "), href: "/sales/orders" });
    }
    if (has("finance")) {
      const due = invoices.filter(isOverdue);
      if (due.length) out.push({ id: `due:${due.map((i) => i.id).sort().join()}`, tone: "warning", title: `${due.length} invoice${due.length > 1 ? "s" : ""} overdue`, body: due.slice(0, 3).map((i) => i.number).join(", "), href: "/finance/ageing" });
    }
    return out.sort((a, b) => Number(b.tone === "danger") - Number(a.tone === "danger"));
  }, [modules, items, challans, orders, invoices, wcs]);
}
