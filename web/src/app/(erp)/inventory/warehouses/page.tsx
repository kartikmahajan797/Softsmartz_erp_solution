"use client";

import * as React from "react";
import { toast } from "sonner";
import { ListPage } from "@/components/erp/list-page";
import type { Column } from "@/components/erp/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { WarehouseChip } from "@/components/inventory/shared";
import { partyById, type Warehouse, type WarehouseType, type WarehouseUse } from "@/lib/data/masters";
import { useRole } from "@/lib/store/app";
import { useInventory } from "@/lib/store/inventory";
import { formatINR, formatLakh } from "@/lib/utils";

const TYPE: Record<WarehouseType, { label: string; tone: "info" | "progress" | "warning" | "danger" | "brand" }> = {
  stores: { label: "Stores", tone: "info" },
  wip: { label: "Work in progress", tone: "progress" },
  hold: { label: "Quality hold", tone: "warning" },
  scrap: { label: "Scrap", tone: "danger" },
  jobwork: { label: "Job-worker (virtual)", tone: "brand" },
};
const USE: Record<WarehouseUse, string> = {
  receipts: "Goods receipts",
  production: "Production (WIP)",
  dispatch: "Deliveries",
};
/** Roles that may set up warehouses. */
const EDIT_ROLES = ["owner", "manager", "production", "store"];

type Row = Warehouse & { items: number; batches: number; value: number };

export default function WarehousesPage() {
  const role = useRole();
  const warehouses = useInventory((s) => s.warehouses);
  const lots = useInventory((s) => s.lots);
  const [editing, setEditing] = React.useState<Warehouse | null>(null);
  const canEdit = EDIT_ROLES.includes(role.key);

  const rows: Row[] = React.useMemo(
    () =>
      warehouses.map((w) => {
        const mine = lots.filter((l) => l.warehouseId === w.id && l.qty !== 0);
        return { ...w, items: new Set(mine.map((l) => l.itemId)).size, batches: mine.length, value: mine.reduce((a, l) => a + l.qty * l.unitCost, 0) };
      }),
    [warehouses, lots],
  );

  const columns: Column<Row>[] = [
    { key: "code", header: "Code", value: (w) => w.code, cell: (w) => <WarehouseChip id={w.id} /> },
    {
      key: "name",
      header: "Name",
      value: (w) => w.name,
      cell: (w) => (
        <span className="font-medium">
          {w.name}
          {w.active === false && <span className="ml-2 text-xs font-normal text-ink-3">(inactive)</span>}
        </span>
      ),
    },
    { key: "type", header: "Type", value: (w) => w.type, cell: (w) => <Badge tone={TYPE[w.type].tone} dot={false}>{TYPE[w.type].label}</Badge> },
    { key: "use", header: "Default for", value: (w) => (w.defaultFor ? USE[w.defaultFor] : ""), cell: (w) => (w.defaultFor ? <span className="text-ink-2">{USE[w.defaultFor]}</span> : <span className="text-ink-3">—</span>) },
    { key: "items", header: "Items", align: "right", value: (w) => w.items, cell: (w) => w.items },
    { key: "batches", header: "Stock lines", align: "right", value: (w) => w.batches, cell: (w) => w.batches },
    { key: "value", header: "Stock value", align: "right", cost: true, value: (w) => w.value, cell: (w) => formatINR(w.value), total: (rs) => formatLakh(rs.reduce((a, w) => a + w.value, 0)) },
    {
      key: "note",
      header: "Notes",
      sortable: false,
      cell: (w) => (
        <span className="text-xs text-ink-3">
          {w.type === "jobwork"
            ? `At ${partyById(w.partyId ?? "").name}; still owned by you (ITC-04)`
            : w.type === "hold"
              ? "Excluded from free stock until accepted"
              : w.type === "scrap"
                ? "Valued at recoverable scrap rate"
                : "Counts towards free stock"}
        </span>
      ),
    },
  ];

  return (
    <>
      <ListPage
        title="Warehouses"
        crumbs={[{ label: "Inventory", href: "/inventory/stock" }, { label: "Warehouses" }]}
        rows={rows}
        columns={columns}
        search={(w) => `${w.code} ${w.name} ${w.type}`}
        onNew={canEdit ? () => setEditing({ id: "", code: "", name: "", type: "stores" }) : undefined}
        newLabel="New warehouse"
        onRowClick={canEdit ? (w) => setEditing(warehouses.find((x) => x.id === w.id) ?? null) : undefined}
        filters={[
          { key: "own", label: "Own locations", group: "t", test: (w) => w.type !== "jobwork" },
          { key: "jw", label: "Job-worker locations", group: "t", test: (w) => w.type === "jobwork" },
        ]}
        groups={[{ key: "type", label: "Type", by: (w) => TYPE[w.type].label }]}
      />
      <WarehouseDialog warehouse={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function WarehouseDialog({ warehouse, onClose }: { warehouse: Warehouse | null; onClose: () => void }) {
  const warehouses = useInventory((s) => s.warehouses);
  const lots = useInventory((s) => s.lots);
  const [d, setD] = React.useState<Warehouse>({ id: "", code: "", name: "", type: "stores" });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [shown, setShown] = React.useState<Warehouse | null>(null);
  // Start from the warehouse being edited each time the dialog opens.
  if (warehouse !== shown) {
    setShown(warehouse);
    if (warehouse) {
      setD(warehouse);
      setErrors({});
    }
  }

  const isNew = !d.id;
  const holdsStock = !isNew && lots.some((l) => l.warehouseId === d.id && l.qty !== 0);
  const isJw = d.type === "jobwork";

  const save = () => {
    const e: Record<string, string> = {};
    if (!d.code.trim()) e.code = "Code is required";
    else if (!/^[A-Z0-9-]+$/.test(d.code)) e.code = "Use capitals, digits and hyphens";
    else if (warehouses.some((w) => w.code === d.code && w.id !== d.id)) e.code = "Code already exists";
    if (!d.name.trim()) e.name = "Name is required";
    if (d.active === false && d.defaultFor) e.defaultFor = "An inactive warehouse cannot be a default";
    if (d.active === false && holdsStock) e.active = "Move its stock out before deactivating";
    setErrors(e);
    if (Object.keys(e).length) return;
    const saved = useInventory.getState().saveWarehouse({ ...d, name: d.name.trim(), defaultFor: d.defaultFor || undefined });
    toast.success(isNew ? `${saved.code} created` : `${saved.code} saved`);
    onClose();
  };

  return (
    <Dialog
      open={!!warehouse}
      onOpenChange={(o) => !o && onClose()}
      title={isNew ? "New warehouse" : `Edit ${d.code}`}
      description="Stock is kept per warehouse. The default for a use is where that document posts unless you pick another."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>Save</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Code" required error={errors.code} htmlFor="wh-code" hint={holdsStock ? "Locked: this warehouse holds stock" : undefined}>
          <Input id="wh-code" className="font-mono" aria-invalid={!!errors.code} value={d.code} disabled={holdsStock} onChange={(e) => setD({ ...d, code: e.target.value.toUpperCase() })} placeholder="RMS-2" />
        </Field>
        <Field label="Name" required error={errors.name} htmlFor="wh-name">
          <Input id="wh-name" aria-invalid={!!errors.name} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Raw Material Stores 2" />
        </Field>
        <Field label="Type" required htmlFor="wh-type" hint={isJw ? "Job-worker locations are created automatically when you issue a job-work challan" : undefined}>
          <Select id="wh-type" value={d.type} disabled={holdsStock || isJw} onChange={(e) => setD({ ...d, type: e.target.value as WarehouseType, defaultFor: undefined })}>
            {(Object.keys(TYPE) as WarehouseType[]).filter((t) => t !== "jobwork" || isJw).map((t) => <option key={t} value={t}>{TYPE[t].label}</option>)}
          </Select>
        </Field>
        {!isJw && (
          <Field label="Default for" error={errors.defaultFor} htmlFor="wh-use" hint="Only one warehouse is the default for each use; choosing it here moves it from the other one">
            <Select id="wh-use" value={d.defaultFor ?? ""} onChange={(e) => setD({ ...d, defaultFor: (e.target.value || undefined) as WarehouseUse | undefined })}>
              <option value="">—</option>
              {(Object.keys(USE) as WarehouseUse[])
                .filter((u) => (u === "production" ? d.type === "wip" || d.type === "stores" : d.type === "stores" || (u === "receipts" && d.type === "hold")))
                .map((u) => <option key={u} value={u}>{USE[u]}</option>)}
            </Select>
          </Field>
        )}
        {!isNew && (
          <Field label="Status" error={errors.active} htmlFor="wh-active">
            <Select id="wh-active" value={d.active === false ? "inactive" : "active"} onChange={(e) => setD({ ...d, active: e.target.value === "active" })}>
              <option value="active">Active</option>
              <option value="inactive">Inactive (hidden from pick-lists)</option>
            </Select>
          </Field>
        )}
      </div>
    </Dialog>
  );
}
