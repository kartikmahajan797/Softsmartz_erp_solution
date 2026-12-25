import type { Checked, Entity, Existing, Row } from "@/lib/import";
import type { Party } from "@/lib/data/masters";
import { type StockItem, useInventory } from "@/lib/store/inventory";
import { usePurchase } from "@/lib/store/purchase";
import { useSales } from "@/lib/store/sales";
import { tenantApi } from "@/lib/tenant-sync";
import { TODAY } from "@/lib/utils";

/* Saves checked import rows, a few at a time, and reports each row the server refused. */

export const existingRecords = (): Existing => ({
  items: useInventory.getState().items,
  customers: useSales.getState().customers,
  vendors: usePurchase.getState().vendors,
  warehouses: useInventory.getState().warehouses.filter((w) => w.active !== false),
});

const newId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
/** The same stock line always gets the same id, so loading a file twice cannot double the stock. */
async function openingId(d: Row) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${d.itemId}|${d.warehouseId}|${d.batch}`));
  return `op_${[...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function itemRecord(d: Row, given: (k: string) => boolean, old: StockItem | undefined, user: string): StockItem {
  const at = `${TODAY}T${new Date().toTimeString().slice(0, 8)}`;
  const log = { id: `a${Date.now()}`, at, user, kind: (old ? "updated" : "created") as "updated" | "created", text: old ? "Updated by data import" : "Created by data import" };
  if (old) {
    return {
      ...old, name: d.name, hsn: d.hsn,
      ...(given("nameHi") ? { nameHi: d.nameHi } : {}), ...(given("gstRate") ? { gstRate: Number(d.gstRate) } : {}),
      ...(given("type") ? { category: d.category } : {}), ...(given("reorderLevel") ? { reorderLevel: Number(d.reorderLevel) } : {}),
      ...(given("standardCost") ? { standardCost: Number(d.standardCost) } : {}), activities: [log, ...old.activities],
    };
  }
  return {
    id: newId("itm"), code: d.code, name: d.name, nameHi: d.nameHi ?? "", type: d.type as StockItem["type"], category: d.category, uom: d.uom, hsn: d.hsn, gstRate: Number(d.gstRate),
    valuation: "Weighted avg", batchTracked: true, reorderLevel: Number(d.reorderLevel), reorderQty: Number(d.reorderLevel), standardCost: Number(d.standardCost), onHand: 0, reserved: 0, avgCost: 0,
    uoms: [{ uom: d.uom, factor: 1, use: "Stock" }], hasMovements: false, activities: [log],
  };
}

function partyRecord(entity: "customers" | "vendors", d: Row, given: (k: string) => boolean, old: Party | undefined): Party {
  const place = given("gstin") || given("state") || !old ? { state: d.state, stateCode: d.stateCode } : {};
  const optional = {
    ...(given("gstin") ? { gstin: d.gstin } : {}), ...(given("city") ? { city: d.city } : {}), ...(given("contact") ? { contact: d.contact } : {}), ...(given("phone") ? { phone: d.phone } : {}),
    ...(given("creditLimit") ? { creditLimit: Number(d.creditLimit) } : {}), ...(given("paymentTermsDays") ? { paymentTermsDays: Number(d.paymentTermsDays) } : {}),
    ...(given("msme") ? { msme: !/^(no|n|false|0|-)$/i.test(d.msme) } : {}),
  };
  const base: Party = old ?? { id: newId(entity === "customers" ? "cus" : "ven"), code: "", name: d.name, type: [entity === "customers" ? "customer" : "vendor"], gstin: "", city: "", contact: "", phone: "", state: d.state, stateCode: d.stateCode, paymentTermsDays: Number(d.paymentTermsDays), outstanding: 0 };
  return { ...base, name: d.name, ...place, ...optional };
}

export async function runImport(entity: Entity, checked: Checked, raw: Map<number, Row>, user: string, onProgress: (done: number) => void) {
  const inv = useInventory.getState();
  const live = inv.mode === "api";
  const failed: { row: number; error: string }[] = [];
  let saved = 0;
  let already = 0;
  const one = async ({ row, data: d, existingId }: Checked["ready"][number]) => {
    const given = (k: string) => !!raw.get(row)?.[k]?.trim();
    if (entity === "items") {
      const record = itemRecord(d, given, inv.items.find((i) => i.id === existingId), user);
      if (live) await tenantApi("inventory", `/item/${record.id}`, "PUT", { record });
      else useInventory.getState().saveItem(record, user);
    } else if (entity === "opening") {
      const move = { itemId: d.itemId, warehouseId: d.warehouseId, batch: d.batch, type: "opening" as const, qty: Number(d.qty), unitCost: Number(d.unitCost), doc: "OPENING", by: user };
      if (!live) { useInventory.getState().postMovement(move); return; }
      const id = await openingId(d);
      if (useInventory.getState().movements.some((m) => m.id === id)) { already++; return; }
      await tenantApi("inventory", `/movement/${id}`, "PUT", { record: { ...move, id, at: `${TODAY}T${new Date().toTimeString().slice(0, 8)}` } });
    } else {
      const old = (entity === "customers" ? useSales.getState().customers : usePurchase.getState().vendors).find((p) => p.id === existingId);
      const record = partyRecord(entity, d, given, old);
      if (live) await tenantApi(entity === "customers" ? "sales" : "purchase", `/${entity === "customers" ? "customer" : "vendor"}/${record.id}`, "PUT", { record });
      else if (entity === "customers") { if (old) useSales.getState().updateCustomer(old.id, record); else useSales.getState().addCustomer(record); }
      else if (old) usePurchase.getState().updateVendor(old.id, { ...record, type: record.type });
      else usePurchase.getState().addVendor({ ...record, type: record.type });
    }
    saved++;
  };
  const queue = [...checked.ready];
  let done = 0;
  // Four at a time: quick, without crowding out other users.
  await Promise.all(Array.from({ length: live ? 4 : 1 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try { await one(next); } catch (e) { failed.push({ row: next.row, error: e instanceof Error ? e.message : "Could not save" }); }
      onProgress(++done);
    }
  }));
  if (live) await Promise.allSettled([useSales.getState().loadTenant(), usePurchase.getState().loadTenant(), useInventory.getState().loadTenant()]);
  return { saved, already, failed: failed.sort((a, b) => a.row - b.row) };
}
