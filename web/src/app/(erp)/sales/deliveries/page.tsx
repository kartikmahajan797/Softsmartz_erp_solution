"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, Printer } from "lucide-react";
import { toast } from "sonner";
import { ListPage } from "@/components/erp/list-page";
import type { Column } from "@/components/erp/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PrintDelivery } from "@/components/documents/print-document";
import { partyById } from "@/lib/data/masters";
import { type DeliveryChallan, useSales } from "@/lib/store/sales";
import { useFinance } from "@/lib/store/finance";
import { formatDate, formatINR, formatLakh, formatNum } from "@/lib/utils";

export default function DeliveriesPage() {
  const [printing, setPrinting] = React.useState<DeliveryChallan | null>(null);
  const router = useRouter();
  const deliveries = useSales((s) => s.deliveries);
  const orders = useSales((s) => s.orders);
  const create = useFinance((s) => s.createInvoiceFromDelivery);

  const [busy, setBusy] = React.useState(false);

  const invoice = async (d: DeliveryChallan) => {
    const so = orders.find((o) => o.number === d.soNumber);
    const line = so?.lines.find((l) => Math.abs(d.value / d.qty - l.rate * (1 - l.discountPct / 100)) < 1) ?? so?.lines[0];
    const inv = await create({ id: d.id, number: d.number, soNumber: d.soNumber, customerId: d.customerId, qty: d.qty, value: d.value, vehicle: d.vehicle, itemId: line?.itemId ?? "i9", discountPct: line?.discountPct ?? 0 });
    useSales.getState().markDeliveryInvoiced(d.id);
    toast.success(`Draft invoice ${inv.number} created`, { description: `From ${d.number} · review and post`, action: { label: "Open", onClick: () => router.push(`/finance/invoices/${inv.id}`) } });
  };
  /** One at a time, so invoice numbers follow the challan order. */
  const invoiceAll = async (rows: DeliveryChallan[]) => {
    setBusy(true);
    for (const d of rows) {
      try {
        await invoice(d);
      } catch (error) {
        toast.error(`${d.number} was not invoiced`, { description: error instanceof Error ? error.message : undefined });
      }
    }
    setBusy(false);
  };

  const columns: Column<DeliveryChallan>[] = [
    { key: "number", header: "Challan", value: (r) => r.number, cell: (r) => <span className="font-mono text-[12.5px] font-medium">{r.number}</span> },
    { key: "date", header: "Date", value: (r) => r.date, cell: (r) => formatDate(r.date) },
    { key: "customer", header: "Customer", value: (r) => partyById(r.customerId).name, cell: (r) => <span className="font-medium">{partyById(r.customerId).name}</span> },
    { key: "so", header: "Sales order", value: (r) => r.soNumber, cell: (r) => <span className="font-mono text-xs">{r.soNumber}</span> },
    { key: "vehicle", header: "Vehicle", value: (r) => r.vehicle, cell: (r) => (r.vehicle ? <span className="font-mono text-xs">{r.vehicle}</span> : <span className="text-ink-3">—</span>) },
    { key: "qty", header: "Qty", align: "right", value: (r) => r.qty, cell: (r) => formatNum(r.qty), total: (rows) => formatNum(rows.reduce((a, r) => a + r.qty, 0)) },
    { key: "value", header: "Value", align: "right", value: (r) => r.value, cell: (r) => formatINR(r.value), total: (rows) => formatLakh(rows.reduce((a, r) => a + r.value, 0)) },
    { key: "status", header: "Status", value: (r) => r.status, cell: (r) => <StatusBadge status={r.status} /> },
    {
      key: "invoiced",
      header: "Invoice",
      value: (r) => (r.invoiced ? 1 : 0),
      cell: (r) =>
        r.invoiced ? (
          <Badge tone="success">Invoiced</Badge>
        ) : r.status === "posted" ? (
          <Button size="xs" variant="subtle" disabled={busy} onClick={(e) => { e.stopPropagation(); void invoiceAll([r]); }}>
            <FileText className="!size-3" /> Create invoice
          </Button>
        ) : (
          <span className="text-xs text-ink-3">Post challan first</span>
        ),
    },
    { key: "print", header: "", sortable: false, cell: (r) => <Button size="xs" variant="ghost" aria-label={`Print ${r.number}`} onClick={(e) => { e.stopPropagation(); setPrinting(r); }}><Printer className="!size-3" /> Print</Button> },
  ];

  return (<>
    {printing && <PrintDelivery delivery={printing} onClose={() => setPrinting(null)} />}
    <ListPage
      title="Delivery challans"
      crumbs={[{ label: "Sales", href: "/sales/orders" }, { label: "Delivery challans" }]}
      rows={deliveries}
      columns={columns}
      search={(r) => `${r.number} ${r.soNumber} ${partyById(r.customerId).name} ${r.vehicle}`}
      placeholder="Search challan, order, customer, vehicle…"
      onRowClick={(r) => {
        const so = orders.find((o) => o.number === r.soNumber);
        if (so) router.push(`/sales/orders/${so.id}`);
      }}
      filters={[
        { key: "uninv", label: "Not invoiced", group: "i", test: (r) => !r.invoiced && r.status === "posted" },
        { key: "draft", label: "Draft challans", group: "s", test: (r) => r.status === "draft" },
      ]}
      groups={[
        { key: "customer", label: "Customer", by: (r) => partyById(r.customerId).name },
        { key: "so", label: "Sales order", by: (r) => r.soNumber },
      ]}
      bulkActions={[
        {
          label: "Create invoices",
          variant: "primary",
          run: (rows) => {
            const ok = rows.filter((r) => !r.invoiced && r.status === "posted");
            void invoiceAll(ok);
            if (!ok.length) toast.error("Select posted challans that are not invoiced");
          },
        },
      ]}
    />
  </>);
}
