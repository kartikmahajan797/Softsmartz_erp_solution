"use client";

import * as React from "react";
import Link from "next/link";
import { Download, FileCode2, Info } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { Card } from "@/components/erp/form-view";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { company } from "@/lib/data/masters";
import { monthStart } from "@/lib/platform-clock";
import { useRole } from "@/lib/store/app";
import { invTotals, useFinance } from "@/lib/store/finance";
import { useInventory } from "@/lib/store/inventory";
import { billTotals, usePurchase } from "@/lib/store/purchase";
import { useSales } from "@/lib/store/sales";
import { buildVouchers, mastersXml, type TallyData, vouchersXml } from "@/lib/tally";
import { formatDate, formatDateTime, TODAY } from "@/lib/utils";
import { saveFile } from "@/lib/xlsx";

const TYPES = ["Sales", "Purchase", "Receipt", "Payment", "Credit Note", "Debit Note"];

/** Tally export from the company's own posted documents. */
export function LiveTally() {
  const role = useRole();
  const [from, setFrom] = React.useState(() => monthStart());
  const [to, setTo] = React.useState(TODAY);
  const [tallyName, setTallyName] = React.useState(company.name);
  const { invoices, notes, payments, tally: runs, addTallyRun } = useFinance();
  const bills = usePurchase((s) => s.bills);
  const vendors = usePurchase((s) => s.vendors);
  const customers = useSales((s) => s.customers);
  const items = useInventory((s) => s.items);
  const canExport = ["owner", "accountant"].includes(role.key);

  const data: TallyData = { company: tallyName.trim() || company.name, from, to, invoices, notes, payments, bills, parties: [...customers, ...vendors], items, homeState: company.state, invoiceTotals: invTotals, billTotals };
  const vouchers = buildVouchers(data);
  const valid = !!from && !!to && from <= to;

  const exportMasters = () => {
    const { xml, count } = mastersXml(data);
    saveFile("tally-masters.xml", xml, "application/xml");
    toast.success("Masters downloaded", { description: `${count} ledgers, units and stock items` });
  };
  const exportVouchers = async () => {
    const { xml, count } = vouchersXml(data);
    const file = `tally-vouchers-${from}-to-${to}.xml`;
    saveFile(file, xml, "application/xml");
    try {
      await addTallyRun({ at: `${TODAY}T${new Date().toTimeString().slice(0, 8)}`, period: `${from} to ${to}`, mode: "commercial", vouchers: count, masters: 0, user: role.user, status: "completed", file });
      toast.success(`${count} vouchers downloaded`);
    } catch (e) {
      toast.warning("The file is downloaded, but the export was not added to the history", { description: e instanceof Error ? e.message : undefined });
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-line bg-surface px-4 py-2.5 sm:px-6"><Breadcrumbs items={[{ label: "Finance & GST", href: "/finance/invoices" }, { label: "Tally" }]} /></div>
      <div className="mx-auto w-full max-w-[1100px] space-y-4 p-3 sm:p-5">
        <div className="flex items-start gap-3 rounded-xl border border-info/20 bg-info-bg px-4 py-3 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-info" />
          <p>Import the masters file in Tally first, then the vouchers file. Import into a copy of your Tally company the first time and have your CA check it. Importing the same period twice can create duplicate vouchers.</p>
        </div>
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <Card title="1. Vouchers for a period">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="From" layout="vertical" htmlFor="tf"><Input id="tf" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To" layout="vertical" htmlFor="tt"><Input id="tt" type="date" value={to} min={from} max={TODAY} onChange={(e) => setTo(e.target.value)} /></Field>
              <Field label="Company name in Tally" layout="vertical" htmlFor="tc" className="sm:col-span-2" hint="Must match the name in Tally exactly"><Input id="tc" value={tallyName} onChange={(e) => setTallyName(e.target.value)} /></Field>
            </div>
            <table className="mt-4 w-full text-sm">
              <tbody>
                {TYPES.map((t) => <tr key={t} className="border-t border-line"><td className="py-1.5">{t}</td><td className="tabular py-1.5 text-right">{vouchers.filter((v) => v.type === t).length}</td></tr>)}
                <tr className="border-t border-line-strong font-semibold"><td className="py-2">Total</td><td className="tabular py-2 text-right">{vouchers.length}</td></tr>
              </tbody>
            </table>
            <Button className="mt-3" variant="primary" disabled={!canExport || !valid || !vouchers.length} onClick={() => void exportVouchers()}><FileCode2 /> Download vouchers XML</Button>
            {!canExport && <p className="mt-2 text-xs text-ink-3">Only the owner or accountant can export.</p>}
          </Card>
          <div className="space-y-4">
            <Card title="2. Masters">
              <p className="text-sm text-ink-2">{customers.length} customers, {vendors.length} vendors and {items.length} stock items, with GST and bank ledgers.</p>
              <Button className="mt-3" disabled={!canExport} onClick={exportMasters}><Download /> Download masters XML</Button>
            </Card>
            <Card title="Bring data in from Tally">
              <p className="text-sm text-ink-2">Customers, vendors, items and opening stock can be read from a Tally XML export.</p>
              <Link href="/settings/import" className="mt-3 inline-block text-sm font-medium text-primary-700 hover:underline">Open data import</Link>
            </Card>
          </div>
        </div>
        <Card title="Export history" bodyClassName="p-0">
          {runs.length === 0 ? <p className="px-4 py-6 text-center text-sm text-ink-3">No exports yet.</p> : (
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-xs text-ink-2"><tr>{["When", "Period", "Vouchers", "By"].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody>{runs.map((r) => <tr key={r.id} className="border-t border-line"><td className="px-4 py-2">{formatDateTime(r.at)}</td><td className="px-4 py-2">{r.period.split(" to ").map(formatDate).join(" to ")}</td><td className="tabular px-4 py-2">{r.vouchers}</td><td className="px-4 py-2">{r.user}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
