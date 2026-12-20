"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ListPage } from "@/components/erp/list-page";
import type { Column } from "@/components/erp/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { Mono } from "@/components/manufacturing/common";
import { itemById } from "@/lib/data/masters";
import { useApp } from "@/lib/store/app";
import { useInventory } from "@/lib/store/inventory";
import { type Bom, itemName, stdCost, useMfg } from "@/lib/store/manufacturing";
import { formatDate, formatINR } from "@/lib/utils";

export default function BomsPage() {
  const router = useRouter();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newItemId, setNewItemId] = React.useState("");
  const boms = useMfg((s) => s.boms);
  const wcs = useMfg((s) => s.wcs);
  const lang = useApp((s) => s.lang);
  const inventoryItems = useInventory((s) => s.items);

  const columns: Column<Bom>[] = [
    { key: "code", header: "BOM", value: (b) => `${b.code} ${b.version}`, cell: (b) => <Mono>{b.code}</Mono> },
    {
      key: "item",
      header: "Product",
      className: "py-1.5",
      value: (b) => itemById(b.itemId).name,
      cell: (b) => (
        <div>
          <div className="font-medium">{itemName(b.itemId, lang)}</div>
          <div className="font-mono text-2xs text-ink-3">{itemById(b.itemId).code}</div>
        </div>
      ),
    },
    { key: "version", header: "Version", align: "center", value: (b) => b.version, cell: (b) => <Badge tone="brand" dot={false}>v{b.version}</Badge> },
    { key: "type", header: "Type", value: (b) => itemById(b.itemId).type, cell: (b) => (itemById(b.itemId).type === "wip" ? <Badge tone="progress" dot={false}>Sub-assembly</Badge> : <Badge tone="neutral" dot={false}>Finished good</Badge>) },
    { key: "lines", header: "Components", align: "right", value: (b) => b.lines.length, cell: (b) => b.lines.length },
    { key: "ops", header: "Operations", align: "right", value: (b) => b.routing.length, cell: (b) => b.routing.length },
    { key: "byp", header: "By-products", align: "right", value: (b) => b.outputs.filter((o) => !o.isMain).length, cell: (b) => b.outputs.filter((o) => !o.isMain).length || "—" },
    { key: "cost", header: "Std cost / unit", align: "right", cost: true, value: (b) => stdCost(b, boms, 0, wcs).total, cell: (b) => formatINR(stdCost(b, boms, 0, wcs).total) },
    { key: "eff", header: "Effective from", value: (b) => b.effectiveFrom, cell: (b) => formatDate(b.effectiveFrom) },
    { key: "status", header: "Status", value: (b) => b.status, cell: (b) => <StatusBadge status={b.status} /> },
  ];

  return (
    <>
    <ListPage
      title="Bills of materials"
      crumbs={[{ label: "Manufacturing", href: "/manufacturing/work-orders" }, { label: "Bills of materials" }]}
      rows={boms}
      columns={columns}
      newLabel="New BOM"
      onNew={() => {
        const products = inventoryItems.filter((item) => item.type === "fg" || item.type === "wip");
        if (!products.length) {
          toast.error("Add a finished-good or sub-assembly item in Inventory before creating a BOM.");
          return;
        }
        setNewItemId(products[0].id);
        setCreateOpen(true);
      }}
      search={(b) => `${b.code} ${itemById(b.itemId).name} ${itemById(b.itemId).code}`}
      placeholder="Search BOM, product…"
      href={(b) => `/manufacturing/boms/${b.id}`}
      defaultFilters={["active"]}
      filters={[
        { key: "active", label: "Active versions", group: "s", test: (b) => b.status === "active" },
        { key: "draft", label: "Draft versions", group: "s", test: (b) => b.status === "draft" },
        { key: "obs", label: "Obsolete", group: "s", test: (b) => b.status === "obsolete" },
        { key: "byp", label: "Has by-products", group: "x", test: (b) => b.outputs.some((o) => !o.isMain) },
        { key: "jw", label: "Has job-work operation", group: "x", test: (b) => b.routing.some((r) => r.wcId === "jw") },
      ]}
      groups={[
        { key: "item", label: "Product", by: (b) => itemById(b.itemId).name },
        { key: "status", label: "Status", by: (b) => b.status },
      ]}
    />
    <Dialog
      open={createOpen}
      onOpenChange={setCreateOpen}
      title="Create bill of materials"
      description="Start a draft BOM for an item in this tenant’s inventory. Add its components and routing before activating it."
      footer={
        <>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!newItemId}
            onClick={() => {
              const bom = useMfg.getState().createBom(newItemId);
              setCreateOpen(false);
              router.push(`/manufacturing/boms/${bom.id}`);
            }}
          >
            Create draft
          </Button>
        </>
      }
    >
      <Field label="Product" layout="vertical">
        <Select value={newItemId} onChange={(event) => setNewItemId(event.target.value)}>
          {inventoryItems.filter((item) => item.type === "fg" || item.type === "wip").map((item) => (
            <option key={item.id} value={item.id}>{item.code} · {item.name}</option>
          ))}
        </Select>
      </Field>
    </Dialog>
    </>
  );
}
