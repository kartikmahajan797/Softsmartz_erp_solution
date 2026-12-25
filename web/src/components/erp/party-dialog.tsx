"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { company, GST_STATES, type Party, type PartyType, stateName } from "@/lib/data/masters";

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PHONE_RE = /^[+\d][\d\s-]{6,19}$/;

/** Party master fields the dialog edits. Vendors also carry their type (vendor / job-worker) and MSME flag. */
export type PartyInput = Pick<Party, "name" | "gstin" | "state" | "stateCode" | "city" | "contact" | "phone" | "paymentTermsDays"> & {
  creditLimit?: number;
  address?: string;
  pincode?: string;
  email?: string;
  type: PartyType[];
  msme?: boolean;
};

/** Create or edit a customer or vendor. */
export function PartyDialog({
  kind,
  open,
  party: customer,
  onClose,
  onSave,
  onSaved,
}: {
  kind: "customer" | "vendor";
  open: boolean;
  party?: Party;
  onClose: () => void;
  /** Store the record; returns the saved party. */
  onSave: (input: PartyInput, existing?: Party) => Party;
  onSaved: (c: Party, isNew: boolean) => void;
}) {
  const label = kind === "customer" ? "customer" : "vendor";
  const [f, setF] = React.useState({
    name: customer?.name ?? "",
    gstin: customer?.gstin ?? "",
    stateCode: customer?.stateCode ?? company.stateCode,
    city: customer?.city ?? "",
    contact: customer?.contact ?? "",
    phone: customer?.phone ?? "",
    address: customer?.address ?? "",
    pincode: customer?.pincode ?? "",
    email: customer?.email ?? "",
    paymentTermsDays: String(customer?.paymentTermsDays ?? 30),
    creditLimit: customer?.creditLimit ? String(customer.creditLimit) : "",
    jobWorker: !!customer?.type.includes("job_worker"),
    msme: !!customer?.msme,
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const set = (k: "name" | "gstin" | "stateCode" | "city" | "contact" | "phone" | "paymentTermsDays" | "creditLimit" | "address" | "pincode" | "email", v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setErrors((e) => ({ ...e, [k]: "" }));
  };

  const submit = () => {
    const e: Record<string, string> = {};
    const gstin = f.gstin.trim().toUpperCase();
    if (!f.name.trim()) e.name = `Enter the ${label}'s legal name`;
    if (gstin && !GSTIN_RE.test(gstin)) e.gstin = "Enter a valid 15-character GSTIN";
    else if (gstin && gstin.slice(0, 2) !== f.stateCode) e.gstin = `GSTIN starts with ${gstin.slice(0, 2)}, but the state is ${f.stateCode}`;
    if (f.phone && !PHONE_RE.test(f.phone.trim())) e.phone = "Enter a valid phone number";
    if (f.pincode && !/^[1-9]\d{5}$/.test(f.pincode.trim())) e.pincode = "PIN code has 6 digits";
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = "Enter a valid email";
    const terms = Number(f.paymentTermsDays);
    if (!Number.isInteger(terms) || terms < 0 || terms > 365) e.paymentTermsDays = "0 to 365 days";
    const limit = f.creditLimit ? Number(f.creditLimit) : undefined;
    if (limit !== undefined && (!Number.isFinite(limit) || limit < 0)) e.creditLimit = "Enter an amount";
    setErrors(e);
    if (Object.keys(e).length) return;
    const input: PartyInput = {
      name: f.name.trim(), gstin, stateCode: f.stateCode, state: stateName(f.stateCode), city: f.city.trim(),
      contact: f.contact.trim(), phone: f.phone.trim(), paymentTermsDays: terms, address: f.address.trim(), pincode: f.pincode.trim(), email: f.email.trim(),
      ...(kind === "customer"
        ? { type: ["customer"], creditLimit: limit }
        : { type: f.jobWorker ? ["vendor", "job_worker"] : ["vendor"], msme: f.msme }),
    };
    onSaved(onSave(input, customer), !customer);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { if (!o) onClose(); }}
      title={customer ? `Edit ${customer.name}` : `New ${label}`}
      description="The state decides CGST + SGST or IGST on orders."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit}>{customer ? "Save changes" : `Add ${label}`}</Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Legal name" required layout="vertical" error={errors.name} className="sm:col-span-2" htmlFor="cu-name">
          <Input id="cu-name" value={f.name} onChange={(e) => set("name", e.target.value)} aria-invalid={!!errors.name} autoFocus />
        </Field>
        <Field label="GSTIN" layout="vertical" error={errors.gstin} hint={`Leave blank for unregistered ${label}s`} htmlFor="cu-gstin">
          <Input id="cu-gstin" value={f.gstin} maxLength={15} className="font-mono uppercase" aria-invalid={!!errors.gstin}
            onChange={(e) => {
              const v = e.target.value.toUpperCase();
              set("gstin", v);
              if (/^\d{2}/.test(v) && GST_STATES.some(([c]) => c === v.slice(0, 2))) setF((x) => ({ ...x, gstin: v, stateCode: v.slice(0, 2) }));
            }} />
        </Field>
        <Field label="State" required layout="vertical" htmlFor="cu-state">
          <Select id="cu-state" value={f.stateCode} onChange={(e) => set("stateCode", e.target.value)}>
            {GST_STATES.map(([code, name]) => <option key={code} value={code}>{code} - {name}</option>)}
          </Select>
        </Field>
        <Field label="Address" layout="vertical" className="sm:col-span-2" hint="Needed for e-invoice and e-way bill" htmlFor="cu-addr">
          <Input id="cu-addr" value={f.address} maxLength={200} onChange={(e) => set("address", e.target.value)} />
        </Field>
        <Field label="PIN code" layout="vertical" error={errors.pincode} htmlFor="cu-pin">
          <Input id="cu-pin" inputMode="numeric" maxLength={6} value={f.pincode} onChange={(e) => set("pincode", e.target.value)} aria-invalid={!!errors.pincode} />
        </Field>
        <Field label="Email" layout="vertical" error={errors.email} htmlFor="cu-email">
          <Input id="cu-email" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} aria-invalid={!!errors.email} />
        </Field>
        <Field label="City" layout="vertical" htmlFor="cu-city">
          <Input id="cu-city" value={f.city} onChange={(e) => set("city", e.target.value)} />
        </Field>
        <Field label="Contact person" layout="vertical" htmlFor="cu-contact">
          <Input id="cu-contact" value={f.contact} onChange={(e) => set("contact", e.target.value)} />
        </Field>
        <Field label="Phone" layout="vertical" error={errors.phone} htmlFor="cu-phone">
          <Input id="cu-phone" type="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} aria-invalid={!!errors.phone} />
        </Field>
        <Field label="Payment terms (days)" layout="vertical" error={errors.paymentTermsDays} htmlFor="cu-terms">
          <Input id="cu-terms" type="number" min={0} max={365} value={f.paymentTermsDays} onChange={(e) => set("paymentTermsDays", e.target.value)} className="tabular" />
        </Field>
        {kind === "customer" ? (
          <Field label="Credit limit (₹)" layout="vertical" error={errors.creditLimit} hint="Orders above it need approval" className="sm:col-span-2" htmlFor="cu-limit">
            <Input id="cu-limit" type="number" min={0} value={f.creditLimit} onChange={(e) => set("creditLimit", e.target.value)} className="tabular" placeholder="No limit" />
          </Field>
        ) : (
          <div className="flex flex-col gap-2 pt-1 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.jobWorker} onChange={(e) => setF((x) => ({ ...x, jobWorker: e.target.checked }))} /> Also a job-worker (sends work out on challans)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.msme} onChange={(e) => setF((x) => ({ ...x, msme: e.target.checked }))} /> MSME registered (pay within 45 days)
            </label>
          </div>
        )}
      </div>
    </Dialog>
  );
}
