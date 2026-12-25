"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { einvoiceJson, ewayDays, ewayJson, type GstDoc, missingDetails } from "@/lib/einvoice";
import { invoiceDoc } from "@/lib/gst-docs";
import { addDays } from "@/lib/platform-clock";
import { type Invoice, useFinance } from "@/lib/store/finance";
import { TODAY } from "@/lib/utils";
import { saveFile } from "@/lib/xlsx";

/* e-Invoice and e-way bill through the government portals: download the file, upload it there, record the number here. */

export function Missing({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <div className="rounded-md bg-warning-bg px-3 py-2 text-sm text-warning">
      <p className="font-medium">Fill these in first:</p>
      <ul className="ml-4 list-disc">{list.map((m) => <li key={m}>{m}</li>)}</ul>
      <p className="mt-1 text-xs">Company details are in Settings → Company. Customer details are on the customer.</p>
    </div>
  );
}
const fileName = (kind: string, number: string) => `${kind}-${number.replace(/[^A-Za-z0-9]+/g, "-")}.json`;
export const downloadEway = (doc: GstDoc, t: Parameters<typeof ewayJson>[1]) => saveFile(fileName("eway", doc.number), JSON.stringify(ewayJson(doc, t), null, 1), "application/json");
const message = (e: unknown) => (e instanceof Error ? e.message : "Could not save");

export function RecordIrnDialog({ inv, onClose }: { inv: Invoice; onClose: () => void }) {
  const save = useFinance((s) => s.recordIrn);
  const [f, setF] = React.useState({ irn: "", ackNo: "", ackDate: TODAY, qr: "" });
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const doc = invoiceDoc(inv);
  const missing = missingDetails(doc);
  const submit = async () => {
    setBusy(true);
    try {
      await save(inv.id, { irn: f.irn.trim(), ackNo: f.ackNo.trim(), ackDate: f.ackDate, ...(f.qr.trim() ? { qr: f.qr.trim() } : {}) });
      toast.success(`IRN recorded on ${inv.number}`);
      onClose();
    } catch (e) { setErr(message(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`e-Invoice for ${inv.number}`} description="Upload the file on the e-invoice portal, then enter what it gives back."
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" disabled={busy || !f.irn || !f.ackNo} onClick={() => void submit()}>Save IRN</Button></>}>
      <div className="space-y-3">
        <Missing list={missing} />
        <Button disabled={!!missing.length} onClick={() => saveFile(fileName("einvoice", inv.number), JSON.stringify(einvoiceJson(doc), null, 1), "application/json")}><Download /> 1. Download e-invoice JSON</Button>
        <Field label="2. IRN from the portal" layout="vertical" htmlFor="irn" hint="64 characters"><Input id="irn" className="font-mono" value={f.irn} maxLength={64} onChange={(e) => setF({ ...f, irn: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Acknowledgement no." layout="vertical" htmlFor="ack"><Input id="ack" inputMode="numeric" value={f.ackNo} onChange={(e) => setF({ ...f, ackNo: e.target.value })} /></Field>
          <Field label="Acknowledgement date" layout="vertical" htmlFor="ackd"><Input id="ackd" type="date" min={inv.date} max={TODAY} value={f.ackDate} onChange={(e) => setF({ ...f, ackDate: e.target.value })} /></Field>
        </div>
        <Field label="Signed QR text (optional)" layout="vertical" htmlFor="qr" hint="From the portal's response. The portal's own printout carries the QR image."><Textarea id="qr" className="min-h-14 font-mono text-xs" value={f.qr} onChange={(e) => setF({ ...f, qr: e.target.value })} /></Field>
        {err && <p className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger">{err}</p>}
      </div>
    </Dialog>
  );
}

export function RecordEwayDialog({ inv, onClose }: { inv: Invoice; onClose: () => void }) {
  const save = useFinance((s) => s.recordEway);
  const [f, setF] = React.useState({ vehicle: inv.vehicle, km: "", number: "", date: TODAY, validTill: "" });
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const doc = invoiceDoc(inv);
  const km = Number(f.km);
  const ready = /^[A-Z]{2}[A-Z0-9 -]{4,12}$/i.test(f.vehicle.trim()) && km > 0 && km <= 4000;
  const missing = missingDetails(doc, "eway");
  const submit = async () => {
    setBusy(true);
    try {
      await save({ invoiceId: inv.id, number: f.number, date: f.date, validTill: f.validTill || addDays(f.date, ewayDays(km)), vehicle: f.vehicle, distanceKm: km });
      toast.success(`e-Way bill recorded on ${inv.number}`);
      onClose();
    } catch (e) { setErr(message(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`e-Way bill for ${inv.number}`} description="Upload the file on the e-way bill portal, then record the number it gives back."
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" disabled={busy || !ready || !f.number} onClick={() => void submit()}>Save e-way bill</Button></>}>
      <div className="space-y-3">
        <Missing list={missing} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vehicle number" layout="vertical" required htmlFor="rv"><Input id="rv" value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })} placeholder="MH14 GU 4471" /></Field>
          <Field label="Distance (km)" layout="vertical" required htmlFor="rk"><Input id="rk" type="number" min={1} max={4000} value={f.km} onChange={(e) => setF({ ...f, km: e.target.value })} /></Field>
        </div>
        <Button disabled={!ready || !!missing.length} onClick={() => downloadEway(doc, { vehicle: f.vehicle, distanceKm: km })}><Download /> 1. Download e-way bill JSON</Button>
        <Field label="2. e-Way bill number" layout="vertical" htmlFor="rn" hint="12 digits"><Input id="rn" inputMode="numeric" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Generated on" layout="vertical" htmlFor="rd"><Input id="rd" type="date" min={inv.date} max={TODAY} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Valid till" layout="vertical" htmlFor="rt" hint="As printed on the e-way bill"><Input id="rt" type="date" min={f.date} value={f.validTill || (km > 0 ? addDays(f.date, ewayDays(km)) : "")} onChange={(e) => setF({ ...f, validTill: e.target.value })} /></Field>
        </div>
        {err && <p className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger">{err}</p>}
      </div>
    </Dialog>
  );
}
