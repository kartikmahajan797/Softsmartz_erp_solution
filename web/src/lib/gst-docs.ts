import type { GstDoc, GstParty } from "@/lib/einvoice";
import { company, itemById, type Party, partyById } from "@/lib/data/masters";
import type { Invoice } from "@/lib/store/finance";
import type { Challan } from "@/lib/store/jobwork";
import { useSettings } from "@/lib/store/settings";

const seller = (): GstParty => {
  const p = useSettings.getState().profile;
  return { gstin: company.gstin, name: p.legalName || company.name, address: p.address, city: p.city ?? "", pincode: p.pincode ?? "", stateCode: company.stateCode };
};
const side = (p: Party): GstParty => ({ gstin: p.gstin, name: p.name, address: p.address ?? "", city: p.city, pincode: p.pincode ?? "", stateCode: p.stateCode });

export const invoiceDoc = (inv: Invoice): GstDoc => ({
  number: inv.number, date: inv.date, seller: seller(), buyer: side(partyById(inv.customerId)),
  lines: inv.lines.map((l) => { const it = itemById(l.itemId); return { name: it?.name ?? "Item", hsn: l.hsn ?? it?.hsn ?? "", qty: l.qty, uom: it?.uom ?? "nos", rate: l.rate, discountPct: l.discountPct, gstRate: l.gstRate ?? it?.gstRate ?? 0 }; }),
});
/** Goods sent for job-work are not a sale, so no tax is charged on the challan. */
export const challanDoc = (c: Challan): GstDoc => ({
  number: c.number, date: c.date, seller: seller(), buyer: side(partyById(c.jobWorkerId)),
  lines: c.lines.map((l) => { const it = itemById(l.itemId); return { name: l.description || it?.name || "Goods", hsn: it?.hsn ?? "", qty: l.qty, uom: l.uom, rate: l.valuePerUnit, discountPct: 0, gstRate: 0 }; }),
});
