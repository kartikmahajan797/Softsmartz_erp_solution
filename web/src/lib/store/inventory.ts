"use client";

import { create } from "zustand";
import type { Activity } from "@/components/erp/form-view";
import { defaultWarehouse, isFreeStock, type Item, partyById, setRuntimeItems, setRuntimeWarehouses, type Warehouse, whById } from "@/lib/data/masters";
import { useApp } from "@/lib/store/app";
import { createRecordSync, tenantApi } from "@/lib/tenant-sync";
import { TODAY } from "@/lib/utils";
import { toast } from "sonner";

/* ---------------- Types (arch §11: stock_movements, stock_balances) ---------------- */

export type MovementType =
  | "opening"
  | "grn"
  | "issue"
  | "backflush"
  | "fg_receipt"
  | "scrap"
  | "transfer_out"
  | "transfer_in"
  | "jw_out"
  | "jw_in"
  | "adjustment"
  | "count_variance"
  | "dispatch";

export const MOVEMENT_LABEL: Record<MovementType, string> = {
  opening: "Opening",
  grn: "Goods receipt",
  issue: "Material issue",
  backflush: "Backflush",
  fg_receipt: "FG receipt",
  scrap: "Scrap",
  transfer_out: "Transfer out",
  transfer_in: "Transfer in",
  jw_out: "Job-work out",
  jw_in: "Job-work in",
  adjustment: "Adjustment",
  count_variance: "Count variance",
  dispatch: "Dispatch",
};

export interface Movement {
  id: string;
  at: string;
  itemId: string;
  warehouseId: string;
  batch: string;
  type: MovementType;
  qty: number;
  unitCost: number;
  doc: string;
  by: string;
  reverses?: string;
}

/** Stock balance per item × warehouse × batch (derived table; here seeded). */
export interface Lot {
  id: string;
  itemId: string;
  warehouseId: string;
  batch: string;
  qty: number;
  unitCost: number;
  receivedOn: string;
}

export interface StockItem extends Item {
  uoms: { uom: string; factor: number; use: string }[];
  hasMovements: boolean;
  variantNote?: string;
  activities: Activity[];
}

export interface Adjustment {
  id: string;
  number: string;
  kind: "adjustment" | "transfer";
  date: string;
  itemId: string;
  batch: string;
  fromWh: string;
  toWh?: string;
  qty: number; // signed for adjustments, positive for transfers
  reason: string;
  note: string;
  status: "pending_approval" | "posted" | "rejected";
  by: string;
  decidedBy?: string;
  /** Unit cost for stock brought in on a new batch (e.g. opening stock); otherwise the batch's cost is used. */
  rate?: number;
}

export interface CountLine {
  id: string;
  itemId: string;
  batch: string;
  system: number;
  counted: number | null;
}

export interface CountSession {
  id: string;
  number: string;
  warehouseId: string;
  date: string;
  status: "counting" | "submitted" | "approved" | "posted" | "rejected";
  blind: boolean;
  countedBy: string;
  lines: CountLine[];
}

export const ADJ_REASONS = [
  { code: "OPEN", label: "Opening stock" },
  { code: "DMG", label: "Damaged in store" },
  { code: "RUST", label: "Rust / deterioration" },
  { code: "FOUND", label: "Found during audit" },
  { code: "LOSS", label: "Unexplained loss" },
  { code: "WT", label: "Weighment difference" },
  { code: "UOM", label: "UoM conversion correction" },
];

/** Variance (value) above which a count needs Owner / Production head approval. */
export const COUNT_VARIANCE_LIMIT = 5000;

/* ---------------- Store ---------------- */

type Kind = "warehouse" | "item" | "movement" | "adjustment" | "transfer" | "count";
type MoveInput = Omit<Movement, "id" | "at">;

interface InventoryState {
  /** "demo": sample data in memory. "api": the signed-in tenant's own records, saved on the server. */
  mode: "demo" | "api";
  warehouses: Warehouse[];
  items: StockItem[];
  /** Stock balances per item × warehouse × batch. For a tenant they are derived from the movement ledger. */
  lots: Lot[];
  movements: Movement[];
  adjustments: Adjustment[];
  counts: CountSession[];
  /** Quantity reserved per item by open (confirmed) sales orders. */
  reservations: Record<string, number> | null;
  loadTenant: () => Promise<void>;
  resetToDemo: () => void;
  setReservations: (r: Record<string, number> | null) => void;
  /** Create or edit a warehouse. A default use (receipts / production / dispatch) moves off any other warehouse. */
  saveWarehouse: (w: Warehouse) => Warehouse;
  /** The job-worker's virtual warehouse, created the first time stock is sent to them. */
  jobWorkerWarehouse: (partyId: string) => string;
  saveItem: (it: StockItem, user: string) => StockItem;
  logItemNote: (id: string, user: string, text: string) => void;
  requestAdjustment: (a: Omit<Adjustment, "id" | "number" | "status" | "kind" | "date">) => Adjustment;
  postTransfer: (a: Omit<Adjustment, "id" | "number" | "status" | "kind" | "date">) => Adjustment;
  decideAdjustment: (id: string, approve: boolean, user: string) => void;
  setCountLine: (sid: string, lid: string, counted: number | null) => void;
  setCountBlind: (sid: string, blind: boolean) => void;
  addCountLine: (sid: string, itemId: string) => boolean;
  setCountStatus: (sid: string, status: CountSession["status"]) => void;
  postCount: (sid: string, user: string) => void;
  newCount: (warehouseId: string, user: string) => CountSession;
  /** Posts inward/outward stock from another module's document (GRN, job-work challan, work order). */
  postMovement: (m: MoveInput) => Movement;
  /** Takes stock out of a warehouse batch by batch, oldest first (FIFO): delivery challans, material issues. */
  dispatch: (itemId: string, qty: number, doc: string, by: string, warehouseId?: string, type?: MovementType) => Movement[];
}

const stamp = () => `${TODAY}T${new Date().toTimeString().slice(0, 8)}`;
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
/** Next number in a series, from the highest one already loaded (the server has the final say). */
function nextNumber(existing: string[], prefix: string, width: number) {
  const n = existing.filter((x) => x.startsWith(prefix)).map((x) => Number(x.slice(prefix.length))).filter(Number.isFinite);
  return `${prefix}${String((n.length ? Math.max(...n) : 0) + 1).padStart(width, "0")}`;
}

/** Where deliveries pick finished goods from (the warehouse set as default for dispatch). */
export const fgStore = () => defaultWarehouse("dispatch");

export function freeQty(lots: Lot[], itemId: string, wh: string, batch?: string) {
  return lots.filter((l) => l.itemId === itemId && l.warehouseId === wh && (batch === undefined || l.batch === batch)).reduce((a, l) => a + l.qty, 0);
}

function applyMove(lots: Lot[], itemId: string, wh: string, batch: string, delta: number, unitCost: number): Lot[] {
  const hit = lots.find((l) => l.itemId === itemId && l.warehouseId === wh && l.batch === batch);
  if (hit) return lots.map((l) => (l === hit ? { ...l, qty: l.qty + delta } : l));
  return [...lots, { id: `L${Date.now()}${Math.random().toString(36).slice(2, 5)}`, itemId, warehouseId: wh, batch, qty: delta, unitCost, receivedOn: TODAY }];
}

/** Stock balances from the ledger: quantity is the sum of movements, cost the weighted average of what came in. */
export function lotsFromMovements(movements: Movement[]): Lot[] {
  const map = new Map<string, Lot & { inQty: number; inValue: number }>();
  for (const m of [...movements].sort((a, b) => a.at.localeCompare(b.at))) {
    const key = `${m.itemId}|${m.warehouseId}|${m.batch}`;
    const lot = map.get(key) ?? { id: key, itemId: m.itemId, warehouseId: m.warehouseId, batch: m.batch, qty: 0, unitCost: m.unitCost, receivedOn: m.at.slice(0, 10), inQty: 0, inValue: 0 };
    lot.qty += m.qty;
    if (m.qty > 0) {
      lot.inQty += m.qty;
      lot.inValue += m.qty * m.unitCost;
      lot.unitCost = lot.inValue / lot.inQty;
    }
    map.set(key, lot);
  }
  return [...map.values()].map((l) => ({ id: l.id, itemId: l.itemId, warehouseId: l.warehouseId, batch: l.batch, qty: Math.round(l.qty * 1000) / 1000, unitCost: l.unitCost, receivedOn: l.receivedOn }));
}

/** Item master with stock figures (on hand, reserved, average cost) worked out from the current balances. */
function deriveItems(s: Pick<InventoryState, "items" | "lots" | "movements" | "reservations" | "mode">): StockItem[] {
  return s.items.map((i) => {
    const mine = s.lots.filter((l) => l.itemId === i.id);
    const onHand = mine.filter((l) => isFreeStock(l.warehouseId)).reduce((a, l) => a + l.qty, 0);
    const valued = mine.filter((l) => l.qty > 0 && whById(l.warehouseId).type !== "scrap");
    const q = valued.reduce((a, l) => a + l.qty, 0);
    const avgCost = q > 0 ? Math.round((valued.reduce((a, l) => a + l.qty * l.unitCost, 0) / q) * 100) / 100 : i.avgCost || i.standardCost;
    const reserved = s.reservations?.[i.id] ?? 0;
    const hasMovements = s.movements.some((m) => m.itemId === i.id);
    return i.onHand === onHand && i.avgCost === avgCost && i.reserved === reserved && i.hasMovements === hasMovements ? i : { ...i, onHand, avgCost, reserved, hasMovements };
  });
}

/** Current unit cost of an item: its batch's cost if known, else the item's average or standard cost. */
function costOf(s: Pick<InventoryState, "items" | "lots">, itemId: string, batch?: string) {
  const lot = batch !== undefined ? s.lots.find((l) => l.itemId === itemId && l.batch === batch && l.unitCost > 0) : undefined;
  const item = s.items.find((i) => i.id === itemId);
  return lot?.unitCost ?? (item ? item.avgCost || item.standardCost : 0);
}

/** Warehouses a new company starts with (fixed ids, so two users loading at once create them only once). */
const STARTER_WAREHOUSES: Warehouse[] = [
  { id: "wh_rms", code: "RMS", name: "Raw Material Stores", type: "stores", defaultFor: "receipts" },
  { id: "wh_wip", code: "WIP", name: "Shop Floor WIP", type: "wip", defaultFor: "production" },
  { id: "wh_fgs", code: "FGS", name: "Finished Goods Stores", type: "stores", defaultFor: "dispatch" },
  { id: "wh_qch", code: "QCH", name: "QC Hold", type: "hold" },
  { id: "wh_scr", code: "SCR", name: "Scrap Yard", type: "scrap" },
];
/** Signed out of a tenant (demo sign-in): an empty company with the standard warehouses, kept in memory only. */
const demoState = () => ({
  mode: "demo" as const,
  warehouses: STARTER_WAREHOUSES,
  items: [] as StockItem[],
  lots: [] as Lot[],
  movements: [] as Movement[],
  adjustments: [] as Adjustment[],
  counts: [] as CountSession[],
  reservations: {} as Record<string, number> | null,
});

export const useInventory = create<InventoryState>()((set, get) => {
  /** Every change goes through here: balances (tenant) and item stock figures are recomputed, and other modules see them. */
  const put = (fn: (s: InventoryState) => Partial<InventoryState>) =>
    set((s) => {
      const patch = fn(s);
      const next = { ...s, ...patch };
      setRuntimeWarehouses(next.warehouses);
      if (next.mode === "api" && (patch.movements || patch.mode)) next.lots = lotsFromMovements(next.movements);
      const items = deriveItems(next);
      setRuntimeItems(items);
      return { ...patch, lots: next.lots, items };
    });

  const sync = createRecordSync<Kind>({
    base: "inventory",
    enabled: () => get().mode === "api",
    current: (kind, id) => {
      const s = get();
      if (kind === "warehouse") return s.warehouses.find((x) => x.id === id);
      if (kind === "item") return s.items.find((x) => x.id === id);
      if (kind === "movement") return s.movements.find((x) => x.id === id);
      if (kind === "count") return s.counts.find((x) => x.id === id);
      return s.adjustments.find((x) => x.id === id);
    },
    onSaved: (kind, id, saved) => {
      if (kind === "item" || kind === "movement" || kind === "warehouse") return;
      const list = kind === "count" ? get().counts : get().adjustments;
      const prev = list.find((x) => x.id === id)?.number;
      // Another user took this number first: reload, so every link by number is the server's.
      if (prev && prev !== saved.number) void get().loadTenant().catch(() => undefined);
    },
    onError: () => void get().loadTenant().catch(() => undefined),
  });
  const api = () => get().mode === "api";
  const id = (prefix: string, demo: string) => (api() ? newId(prefix) : `${demo}${Date.now()}${Math.random().toString(36).slice(2, 5)}`);
  const numberFor = (kind: "adjustment" | "transfer" | "count", demoBase: number) => {
    const prefix = { adjustment: "ADJ", transfer: "TRF", count: "CNT" }[kind];
    const existing = kind === "count" ? get().counts.map((c) => c.number) : get().adjustments.filter((a) => a.kind === kind).map((a) => a.number);
    return api() ? nextNumber(existing, `${prefix}-${TODAY.slice(0, 4)}-`, 4) : `${prefix}-2026-${String(existing.length + demoBase).padStart(4, "0")}`;
  };
  /** Builds ledger entries, applies them to the balances and saves them. */
  const post = (moves: MoveInput[]) => {
    const made = moves.map((m) => ({ ...m, id: id("mv", "m"), at: stamp() }));
    put((s) => ({
      movements: [...made, ...s.movements],
      lots: made.reduce((lots, m) => applyMove(lots, m.itemId, m.warehouseId, m.batch, m.qty, m.unitCost), s.lots),
    }));
    made.forEach((m) => sync("movement", m.id));
    return made;
  };
  /** Save a record and only then run `next`. If the server refuses (say, an approval), reload and leave stock alone. */
  const afterSaved = (kind: "adjustment" | "transfer" | "count", rid: string, next: () => void) => {
    if (!api()) return next();
    const record = (kind === "count" ? get().counts : get().adjustments).find((x) => x.id === rid);
    void tenantApi("inventory", `/${kind}/${encodeURIComponent(rid)}`, "PUT", { record }).then(next, (error) => {
      toast.error(error instanceof Error ? error.message : "Could not save the change");
      void get().loadTenant().catch(() => undefined);
    });
  };
  const saveCount = (sid: string) => sync("count", sid);

  // Other modules see the sample items with live stock figures from the start.
  setRuntimeWarehouses(STARTER_WAREHOUSES);
  setRuntimeItems([]);

  return {
    ...demoState(),

    loadTenant: async () => {
      const data = await tenantApi<{ warehouses: Warehouse[]; items: StockItem[]; movements: Movement[]; adjustments: Adjustment[]; counts: CountSession[] }>("inventory", "");
      // A new company gets the standard locations; they can be renamed or added to on the Warehouses page.
      const fresh = data.warehouses.length === 0;
      put((s) => ({
        mode: "api",
        warehouses: fresh ? STARTER_WAREHOUSES : data.warehouses,
        items: data.items.map((i) => ({ ...i, activities: i.activities ?? [] })),
        movements: data.movements,
        adjustments: data.adjustments,
        counts: data.counts,
        reservations: s.reservations ?? {},
      }));
      if (fresh) STARTER_WAREHOUSES.forEach((w) => sync("warehouse", w.id));
    },

    resetToDemo: () => put(() => demoState()),

    setReservations: (r) => {
      const cur = get().reservations;
      if (JSON.stringify(cur) === JSON.stringify(r)) return;
      put(() => ({ reservations: r }));
    },

    saveWarehouse: (w) => {
      const exists = get().warehouses.some((x) => x.id === w.id);
      const saved: Warehouse = { ...w, id: exists ? w.id : id("wh", "w") };
      const moved = saved.defaultFor ? get().warehouses.filter((x) => x.id !== saved.id && x.defaultFor === saved.defaultFor).map((x) => x.id) : [];
      put((s) => ({
        warehouses: [
          ...(exists ? [] : [saved]),
          ...s.warehouses.map((x) => (x.id === saved.id ? saved : moved.includes(x.id) ? { ...x, defaultFor: undefined } : x)),
        ],
      }));
      [saved.id, ...moved].forEach((wid) => sync("warehouse", wid));
      return saved;
    },
    jobWorkerWarehouse: (partyId) => {
      const found = get().warehouses.find((w) => w.type === "jobwork" && w.partyId === partyId);
      if (found) return found.id;
      const p = partyById(partyId);
      const base = `JW-${(p.code || "X").replace(/[^A-Z0-9]/gi, "").toUpperCase()}`;
      const taken = new Set(get().warehouses.map((w) => w.code));
      let code = base;
      for (let n = 2; taken.has(code); n++) code = `${base}-${n}`;
      return get().saveWarehouse({ id: "", code, name: `JW: ${p.name}`, type: "jobwork", partyId }).id;
    },

    saveItem: (it, user) => {
      const exists = get().items.some((x) => x.id === it.id);
      const entry: Activity = { id: `a${Date.now()}`, at: stamp(), user, kind: exists ? "updated" : "created", text: exists ? "Item updated" : "Item created" };
      const saved = { ...it, id: exists ? it.id : api() ? newId("itm") : it.id, activities: [entry, ...it.activities] };
      put((s) => ({ items: exists ? s.items.map((x) => (x.id === it.id ? saved : x)) : [saved, ...s.items] }));
      sync("item", saved.id);
      return get().items.find((x) => x.id === saved.id) ?? saved;
    },
    logItemNote: (iid, user, text) => {
      put((s) => ({
        items: s.items.map((x) => (x.id === iid ? { ...x, activities: [{ id: `a${Date.now()}`, at: stamp(), user, kind: "note", text }, ...x.activities] } : x)),
      }));
      sync("item", iid);
    },

    requestAdjustment: (a) => {
      const adj: Adjustment = { ...a, id: id("adj", "a"), number: numberFor("adjustment", 41), kind: "adjustment", date: TODAY, status: "pending_approval" };
      put((s) => ({ adjustments: [adj, ...s.adjustments] }));
      sync("adjustment", adj.id);
      return adj;
    },
    postTransfer: (a) => {
      const t: Adjustment = { ...a, id: id("trf", "t"), number: numberFor("transfer", 116), kind: "transfer", date: TODAY, status: "posted" };
      const cost = costOf(get(), a.itemId, a.batch);
      put((s) => ({ adjustments: [t, ...s.adjustments] }));
      sync("transfer", t.id);
      post([
        { itemId: a.itemId, warehouseId: a.fromWh, batch: a.batch, type: "transfer_out", qty: -a.qty, unitCost: cost, doc: t.number, by: a.by },
        { itemId: a.itemId, warehouseId: a.toWh!, batch: a.batch, type: "transfer_in", qty: a.qty, unitCost: cost, doc: t.number, by: a.by },
      ]);
      return t;
    },
    decideAdjustment: (aid, approve, user) => {
      const a = get().adjustments.find((x) => x.id === aid);
      if (!a || a.status !== "pending_approval") return;
      put((s) => ({ adjustments: s.adjustments.map((x) => (x.id === aid ? { ...x, status: approve ? "posted" : "rejected", decidedBy: user } : x)) }));
      const cost = a.rate ?? costOf(get(), a.itemId, a.batch);
      const move = () => post([{ itemId: a.itemId, warehouseId: a.fromWh, batch: a.batch, type: a.reason === "OPEN" ? "opening" : "adjustment", qty: a.qty, unitCost: cost, doc: a.number, by: a.by }]);
      afterSaved(a.kind, aid, () => { if (approve) move(); });
    },

    setCountLine: (sid, lid, counted) => {
      put((s) => ({ counts: s.counts.map((c) => (c.id === sid ? { ...c, lines: c.lines.map((l) => (l.id === lid ? { ...l, counted } : l)) } : c)) }));
      saveCount(sid);
    },
    setCountBlind: (sid, blind) => {
      put((s) => ({ counts: s.counts.map((c) => (c.id === sid ? { ...c, blind } : c)) }));
      saveCount(sid);
    },
    addCountLine: (sid, itemId) => {
      const c = get().counts.find((x) => x.id === sid)!;
      if (c.lines.some((l) => l.itemId === itemId)) return false;
      const lotsHere = get().lots.filter((l) => l.itemId === itemId && l.warehouseId === c.warehouseId);
      const system = lotsHere.reduce((a, l) => a + l.qty, 0);
      put((s) => ({
        counts: s.counts.map((x) =>
          x.id === sid ? { ...x, lines: [...x.lines, { id: `cl${Date.now()}`, itemId, batch: lotsHere[0]?.batch ?? "—", system, counted: null }] } : x,
        ),
      }));
      saveCount(sid);
      return true;
    },
    setCountStatus: (sid, status) => {
      put((s) => ({ counts: s.counts.map((c) => (c.id === sid ? { ...c, status } : c)) }));
      saveCount(sid);
    },
    postCount: (sid, user) => {
      const c = get().counts.find((x) => x.id === sid)!;
      if (c.status === "posted") return;
      const moves: MoveInput[] = c.lines
        .map((l) => ({ l, v: (l.counted ?? l.system) - l.system }))
        .filter(({ v }) => v !== 0)
        .map(({ l, v }) => ({ itemId: l.itemId, warehouseId: c.warehouseId, batch: l.batch, type: "count_variance" as const, qty: v, unitCost: costOf(get(), l.itemId, l.batch), doc: c.number, by: user }));
      put((s) => ({ counts: s.counts.map((x) => (x.id === sid ? { ...x, status: "posted" } : x)) }));
      afterSaved("count", sid, () => post(moves));
    },
    newCount: (warehouseId, user) => {
      const lines = get()
        .lots.filter((l) => l.warehouseId === warehouseId && l.qty !== 0)
        .map((l, i) => ({ id: `cl${i}`, itemId: l.itemId, batch: l.batch, system: l.qty, counted: null }));
      const c: CountSession = { id: id("cnt", "c"), number: numberFor("count", 13), warehouseId, date: TODAY, status: "counting", blind: true, countedBy: user, lines };
      put((s) => ({ counts: [c, ...s.counts] }));
      saveCount(c.id);
      return c;
    },

    postMovement: (m) => post([m])[0],

    dispatch: (itemId, qty, doc, by, warehouseId = fgStore(), type = "dispatch") => {
      if (!(qty > 0)) return [];
      const fifo = get()
        .lots.filter((l) => l.itemId === itemId && l.warehouseId === warehouseId && l.qty > 0)
        .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn) || a.batch.localeCompare(b.batch));
      const moves: MoveInput[] = [];
      let left = qty;
      for (const l of fifo) {
        if (left <= 0) break;
        const take = Math.min(left, l.qty);
        moves.push({ itemId, warehouseId, batch: l.batch, type, qty: -take, unitCost: l.unitCost, doc, by });
        left -= take;
      }
      // Not enough in the store: the shortfall still leaves (the delivery was posted), shown as negative stock.
      if (left > 0) moves.push({ itemId, warehouseId, batch: fifo[fifo.length - 1]?.batch ?? "—", type, qty: -left, unitCost: costOf(get(), itemId), doc, by });
      return post(moves);
    },
  };
});

/** True while a signed-in tenant's inventory is still loading (pages show "Loading…" instead of "not found"). */
export function useInventoryLoading() {
  const hasSession = useApp((s) => !!s.session);
  const mode = useInventory((s) => s.mode);
  return hasSession && mode !== "api";
}

/** Aggregate stock per item from lots. */
export function stockByItem(lots: Lot[], items: StockItem[]) {
  return items.map((i) => {
    const mine = lots.filter((l) => l.itemId === i.id && l.qty !== 0);
    // Free stock excludes QC hold, scrap and goods lying with job-workers.
    const own = mine.filter((l) => isFreeStock(l.warehouseId));
    const qcHold = mine.filter((l) => whById(l.warehouseId).type === "hold").reduce((a, l) => a + l.qty, 0);
    const onHand = own.reduce((a, l) => a + l.qty, 0);
    const atJw = mine.filter((l) => whById(l.warehouseId).type === "jobwork").reduce((a, l) => a + l.qty, 0);
    const value = mine.reduce((a, l) => a + l.qty * l.unitCost, 0);
    return { item: i, lots: mine, onHand, atJw, qcHold, reserved: i.reserved, free: onHand - i.reserved, value };
  });
}
