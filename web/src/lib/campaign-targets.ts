import type { CampaignTarget } from "@/lib/store/ai";
import { type Party, partyById } from "@/lib/data/masters";
import { addDays } from "@/lib/platform-clock";
import { balanceDue, useFinance } from "@/lib/store/finance";
import { challanState, useJobwork } from "@/lib/store/jobwork";
import { usePurchase } from "@/lib/store/purchase";
import { useSales } from "@/lib/store/sales";
import { TODAY } from "@/lib/utils";

/** The people a campaign audience means today, one entry each, from the company's own records. */
export function liveTargets(audience: string): (CampaignTarget & { partyId: string })[] {
  const out = new Map<string, CampaignTarget & { partyId: string }>();
  const add = (partyId: string, ref: string, amount?: number) => {
    const p: Party = partyById(partyId);
    if (!p.id || !p.phone) return;
    const old = out.get(partyId);
    out.set(partyId, old ? { ...old, ref: `${old.ref}, ${ref}`.slice(0, 200), amount: amount === undefined ? old.amount : (old.amount ?? 0) + amount }
      : { id: `t_${partyId}`.slice(0, 64), partyId, name: p.contact || p.name, company: p.name, phone: p.phone, ref, amount, status: "queued", attempts: 0 });
  };
  const { invoices } = useFinance.getState();
  const { orders, deliveries } = useSales.getState();
  const unpaid = invoices.filter((i) => i.status === "posted" && balanceDue(i) > 0);
  if (audience === "overdue7") unpaid.filter((i) => i.dueDate < addDays(TODAY, -7)).forEach((i) => add(i.customerId, i.number, balanceDue(i)));
  if (audience === "due3") unpaid.filter((i) => i.dueDate >= TODAY && i.dueDate <= addDays(TODAY, 3)).forEach((i) => add(i.customerId, i.number, balanceDue(i)));
  if (audience === "dispatched") deliveries.filter((d) => d.status === "posted" && d.date === TODAY).forEach((d) => add(d.customerId, d.number));
  if (audience === "delayed") orders.filter((o) => ["confirmed", "partially_delivered"].includes(o.status) && o.deliveryDate < addDays(TODAY, -2)).forEach((o) => add(o.customerId, o.number));
  if (audience === "po2") usePurchase.getState().orders.filter((o) => ["approved", "partially_received"].includes(o.status) && o.expectedDate <= addDays(TODAY, 2)).forEach((o) => add(o.vendorId, o.number));
  if (audience === "jw") useJobwork.getState().challans.filter((c) => ["issued", "partially_returned"].includes(c.status) && challanState(c).pending > 0).forEach((c) => add(c.jobWorkerId, c.number));
  if (audience === "delivered3") deliveries.filter((d) => d.status === "posted" && d.date === addDays(TODAY, -3)).forEach((d) => add(d.customerId, d.number));
  return [...out.values()].slice(0, 500);
}
