import type { Pool, PoolClient } from "pg";

/*
 * Cost fields that some roles must not see (FR-PL-02). They are blanked before data leaves the server.
 * Because those users then send records back without the real values, saves put the stored cost back in,
 * and stock movements are valued here. Keep the roles in step with `seesCost` in web/src/lib/store/app.ts.
 * Purchase order and sales rates are not hidden: these roles raise those documents themselves.
 */

type Rec = Record<string, any>;
export const hidesCost = (role: string) => role === "store" || role === "sales";

export const maskItem = (i: Rec): Rec => ({ ...i, standardCost: 0, avgCost: 0 });
export const maskMovement = (m: Rec): Rec => ({ ...m, unitCost: 0 });
export const maskAdjustment = ({ rate: _rate, ...a }: Rec): Rec => a;
export const maskWorkCentre = (w: Rec): Rec => ({ ...w, labourRate: 0, overheadRate: 0 });

/** Unit cost of a batch, else of the item: weighted average of what came in, else the standard cost. */
async function costOf(db: Pool | PoolClient, tenantId: string, itemId: string, batch: string) {
  const r = await db.query(
    `SELECT payload->>'batch' = $3 AS same, SUM((payload->>'qty')::float8 * (payload->>'unitCost')::float8) AS value, SUM((payload->>'qty')::float8) AS qty
     FROM tenant_inventory_records WHERE tenant_id = $1 AND kind = 'movement' AND payload->>'itemId' = $2 AND (payload->>'qty')::float8 > 0 AND (payload->>'unitCost')::float8 > 0 GROUP BY 1`,
    [tenantId, itemId, batch]);
  const own = r.rows.find((x) => x.same);
  if (own) return own.value / own.qty;
  if (r.rows.length) return r.rows[0].value / r.rows[0].qty;
  const item = await db.query("SELECT (payload->>'standardCost')::float8 AS c FROM tenant_inventory_records WHERE tenant_id = $1 AND kind = 'item' AND id = $2", [tenantId, itemId]);
  return item.rows[0]?.c ?? 0;
}

/** Put real costs into an inventory record saved by someone who cannot see them. */
export async function restoreCosts(db: Pool | PoolClient, tenantId: string, kind: string, id: string, record: Rec): Promise<Rec> {
  if (kind === "movement") {
    // A goods receipt is valued at the purchase rate, which these roles do see.
    if (record.type === "grn" && record.unitCost > 0) return record;
    return { ...record, unitCost: await costOf(db, tenantId, String(record.itemId), String(record.batch)) };
  }
  if (kind !== "item" && kind !== "adjustment") return record;
  const old = (await db.query("SELECT payload FROM tenant_inventory_records WHERE tenant_id = $1 AND kind = $2 AND id = $3", [tenantId, kind, id])).rows[0]?.payload as Rec | undefined;
  if (kind === "item") return { ...record, standardCost: old?.standardCost ?? 0, avgCost: old?.avgCost ?? 0 };
  const { rate: _rate, ...rest } = record;
  return old?.rate === undefined ? rest : { ...rest, rate: old.rate };
}
