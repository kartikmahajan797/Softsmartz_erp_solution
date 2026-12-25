"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { company, itemById, type Party, partyById } from "@/lib/data/masters";
import { type DocTemplate, type TemplateKey, useAdmin } from "@/lib/store/admin";
import type { JobCard, WorkOrder } from "@/lib/store/manufacturing";
import type { Challan } from "@/lib/store/jobwork";
import { poTotals, type PurchaseOrder } from "@/lib/store/purchase";
import type { DeliveryChallan } from "@/lib/store/sales";
import { useSettings } from "@/lib/store/settings";
import { formatDate, formatINR, formatNum } from "@/lib/utils";

/*
 * Printable purchase orders, challans and job cards, laid out with the company's saved template.
 * The browser prints them, so "Save as PDF" in the print window makes the PDF.
 */

export const useTemplate = (key: TemplateKey) => useAdmin((s) => s.templates.find((t) => t.key === key)!);

/** A QR code drawn from its real contents, or nothing if there are none. */
export function Qr({ text, size = 96, label }: { text: string; size?: number; label: string }) {
  const path = React.useMemo(() => {
    try {
      const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
      let d = "";
      for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
      return { d, n: modules.size };
    } catch { return null; } // too long to fit in a QR code
  }, [text]);
  return path && <svg viewBox={`-2 -2 ${path.n + 4} ${path.n + 4}`} width={size} height={size} role="img" aria-label={label} shapeRendering="crispEdges"><rect x="-2" y="-2" width={path.n + 4} height={path.n + 4} fill="white" /><path d={path.d} fill="black" /></svg>;
}

/** Full-screen preview; only its contents go to the printer. */
export function PrintPreview({ title, paper, onClose, children }: { title: string; paper: DocTemplate["paper"]; onClose: () => void; children: React.ReactNode }) {
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} data-print-root className="fixed inset-0 z-[100] overflow-y-auto bg-neutral-600/80 print:static print:overflow-visible print:bg-white">
      <style>{`@page { size: ${paper}; margin: 10mm; }`}</style>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2 print:hidden">
        <span className="text-sm font-medium">{title}</span>
        <span className="flex gap-2"><Button variant="primary" autoFocus onClick={() => window.print()}><Printer /> Print or save as PDF</Button><Button onClick={onClose}><X /> Close</Button></span>
      </div>
      <div className="space-y-6 p-4 print:space-y-0 print:p-0">{children}</div>
    </div>, document.body);
}

interface Col { h: string; right?: boolean }
function Page({ t, title, copy, number, meta, party, partyLabel, cols, rows, totals, qr }: {
  t: DocTemplate; title: string; copy?: string; number: string; meta: [string, string][]; party?: Party; partyLabel?: string; cols: Col[]; rows: (string | number)[][]; totals?: [string, string][]; qr?: string;
}) {
  const p = useSettings((s) => s.profile);
  const name = p.legalName || company.name;
  return (
    <article className="mx-auto max-w-[820px] break-after-page bg-white text-[12px] text-black shadow-lg last:break-after-auto print:max-w-none print:shadow-none">
      <div className="h-1.5" style={{ background: t.brandColour, printColorAdjust: "exact" }} />
      <div className="space-y-4 p-6 print:px-0">
        <header className="flex items-start justify-between gap-6 border-b pb-4">
          <div className="flex gap-3">
            {t.showLogo && <div className="flex size-11 shrink-0 items-center justify-center rounded text-base font-bold text-white" style={{ background: t.brandColour, printColorAdjust: "exact" }}>{name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</div>}
            <div><div className="text-[15px] font-semibold">{name}</div><div>{[p.address, p.city, p.pincode].filter(Boolean).join(", ")}</div><div>GSTIN {company.gstin || "—"}</div><div>{[p.email, p.phone].filter(Boolean).join(" · ")}</div></div>
          </div>
          <div className="text-right"><div className="text-base font-semibold uppercase">{title}</div>{copy && <div>{copy}</div>}<div className="mt-1 font-mono font-semibold">{number}</div></div>
        </header>
        <div className="flex justify-between gap-6">
          {party && <div><div className="font-semibold">{partyLabel}</div><div>{party.name}</div><div>{[party.address, party.city, party.state, party.pincode].filter(Boolean).join(", ")}</div>{party.gstin && <div>GSTIN {party.gstin}</div>}</div>}
          <dl className="ml-auto grid grid-cols-[auto_auto] content-start gap-x-4">{meta.filter(([, v]) => v).map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd className="text-right font-medium">{v}</dd></React.Fragment>)}</dl>
          {qr && <Qr text={qr} size={84} label={`QR code for ${number}`} />}
        </div>
        <table className="w-full border-collapse">
          <thead><tr>{cols.map((c) => <th key={c.h} className={`border px-2 py-1 font-semibold ${c.right ? "text-right" : "text-left"}`}>{c.h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className="break-inside-avoid">{r.map((v, j) => <td key={j} className={`border px-2 py-1 align-top ${cols[j].right ? "text-right tabular-nums" : ""}`}>{v}</td>)}</tr>)}</tbody>
        </table>
        {totals && <dl className="ml-auto grid w-64 grid-cols-2 gap-y-0.5">{totals.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd className="text-right font-medium tabular-nums">{v}</dd></React.Fragment>)}</dl>}
        {t.bankDetails && p.bankAccount && <p>Bank: {p.bankName} · A/c {p.bankAccount} · IFSC {p.ifsc}</p>}
        <footer className="flex items-end justify-between gap-6 pt-4"><p className="max-w-md whitespace-pre-line">{t.terms}</p>{t.signature && <div className="shrink-0 text-right"><div>For {name}</div><div className="mt-10 border-t pt-1">Authorised signatory</div></div>}</footer>
      </div>
    </article>
  );
}
const copies = (t: DocTemplate) => (t.copies.length ? t.copies : (["Original"] as DocTemplate["copies"]));
const uom = (id: string) => itemById(id)?.uom ?? "";
const label = (id: string) => { const i = itemById(id); return i ? `${i.name} (${i.code})` : "Item"; };

export function PrintPO({ po, onClose }: { po: PurchaseOrder; onClose: () => void }) {
  const t = useTemplate("po");
  const x = poTotals(po);
  return <PrintPreview title={`Purchase order ${po.number}`} paper={t.paper} onClose={onClose}>{copies(t).map((c) => (
    <Page key={c} t={t} title="Purchase order" copy={c} number={po.number} party={partyById(po.vendorId)} partyLabel="Vendor" meta={[["Date", formatDate(po.date)], ["Expected by", formatDate(po.expectedDate)], ["Payment terms", `${po.paymentTermsDays} days`]]}
      cols={[{ h: "#" }, { h: "Item" }, { h: "HSN" }, { h: "Quantity", right: true }, { h: "Rate", right: true }, { h: "GST", right: true }, { h: "Amount", right: true }]}
      rows={po.lines.map((l, i) => [i + 1, label(l.itemId), itemById(l.itemId)?.hsn ?? "", `${formatNum(l.qty)} ${uom(l.itemId)}`, formatNum(l.rate), `${itemById(l.itemId)?.gstRate ?? 0}%`, formatINR(l.qty * l.rate)])}
      totals={[["Taxable value", formatINR(x.taxable)], ["GST", formatINR(x.total - x.taxable)], ["Total", formatINR(x.total)]]} />
  ))}</PrintPreview>;
}

export function PrintJobworkChallan({ challan: c, onClose }: { challan: Challan; onClose: () => void }) {
  const t = useTemplate("jobwork");
  return <PrintPreview title={`Job-work challan ${c.number}`} paper={t.paper} onClose={onClose}>{copies(t).map((copy) => (
    <Page key={copy} t={t} title="Job-work challan" copy={copy} number={c.number} party={partyById(c.jobWorkerId)} partyLabel="Job-worker" meta={[["Date", formatDate(c.date)], ["Process", c.process], ["Goods", c.goodsClass === "capital" ? "Capital goods" : "Inputs"], ["Vehicle", c.vehicle], ["e-Way bill", c.ewayBill?.number ?? ""]]}
      cols={[{ h: "#" }, { h: "Goods" }, { h: "HSN" }, { h: "Quantity", right: true }, { h: "Value per unit", right: true }, { h: "Taxable value", right: true }]}
      rows={c.lines.map((l, i) => [i + 1, l.description || label(l.itemId), itemById(l.itemId)?.hsn ?? "", `${formatNum(l.qty)} ${l.uom}`, formatNum(l.valuePerUnit), formatINR(l.qty * l.valuePerUnit)])}
      totals={[["Total value", formatINR(c.lines.reduce((a, l) => a + l.qty * l.valuePerUnit, 0))]]} />
  ))}</PrintPreview>;
}

export function PrintDelivery({ delivery: d, onClose }: { delivery: DeliveryChallan; onClose: () => void }) {
  const t = useTemplate("delivery");
  return <PrintPreview title={`Delivery challan ${d.number}`} paper={t.paper} onClose={onClose}>{copies(t).map((copy) => (
    <Page key={copy} t={t} title="Delivery challan" copy={copy} number={d.number} party={partyById(d.customerId)} partyLabel="Deliver to" meta={[["Date", formatDate(d.date)], ["Sales order", d.soNumber], ["Vehicle", d.vehicle]]}
      cols={[{ h: "#" }, { h: "Item" }, { h: "HSN" }, { h: "Quantity", right: true }]}
      rows={d.lines?.length ? d.lines.map((l, i) => [i + 1, label(l.itemId), itemById(l.itemId)?.hsn ?? "", `${formatNum(l.qty)} ${uom(l.itemId)}`]) : [[1, "Goods as per sales order", "", formatNum(d.qty)]]} />
  ))}</PrintPreview>;
}

export function PrintJobCards({ wo, cards, workCentre, onClose }: { wo: WorkOrder; cards: JobCard[]; workCentre: (id: string) => string; onClose: () => void }) {
  const t = useTemplate("jobcard");
  return <PrintPreview title={`Job cards for ${wo.number}`} paper={t.paper} onClose={onClose}>{cards.map((j) => (
    <Page key={j.id} t={t} title="Job card" number={j.number} qr={j.number} meta={[["Work order", wo.number], ["Item", label(wo.itemId)], ["Operation", String(j.seq)], ["Work centre", workCentre(j.wcId)], ["Planned quantity", `${formatNum(j.qtyPlanned)} ${uom(wo.itemId)}`], ["Finish by", formatDate(wo.plannedEnd)]]}
      cols={["Date", "Shift", "Operator", "Start", "Stop", "Good", "Reject", "Reason"].map((h) => ({ h }))} rows={Array.from({ length: 8 }, () => Array(8).fill("\u00a0"))} />
  ))}</PrintPreview>;
}
