/*
 * Data import: guess which column is which, check every row, and turn good rows into records.
 * Plain functions with no app state, so they can be tested on their own. Matching is by rules and
 * text similarity; nothing leaves the browser until the rows are saved.
 */

export type Entity = "items" | "customers" | "vendors" | "opening";
export interface FieldDef { key: string; label: string; required?: boolean; names: string[] }
export interface Issue { row: number; field: string; value: string; error: string; kind: "error" | "warning" }
export interface Existing {
  items: { id: string; code: string; name: string; uom: string }[];
  customers: { id: string; name: string; gstin: string }[];
  vendors: { id: string; name: string; gstin: string }[];
  warehouses: { id: string; code: string; name: string }[];
}
export type Row = Record<string, string>;
export interface Checked { ready: { row: number; data: Row; existingId?: string }[]; issues: Issue[]; skipped: number }

export const FIELDS: Record<Entity, FieldDef[]> = {
  items: [
    { key: "code", label: "Item code", required: true, names: ["item code", "code", "stock item code", "part no", "part number", "sku", "item no", "alias"] },
    { key: "name", label: "Item name", required: true, names: ["item name", "name of item", "name", "description", "stock item", "particulars", "item"] },
    { key: "nameHi", label: "Hindi name", names: ["hindi name", "name hindi"] },
    { key: "uom", label: "Stock UoM", required: true, names: ["uom", "unit", "units", "stock uom", "base unit", "unit of measure"] },
    { key: "hsn", label: "HSN code", required: true, names: ["hsn", "hsn code", "hsn sac", "hsn/sac", "sac"] },
    { key: "gstRate", label: "GST rate %", names: ["gst", "gst %", "gst rate", "tax rate", "igst rate", "tax %"] },
    { key: "type", label: "Item type", names: ["item type", "type", "group", "stock group", "category"] },
    { key: "reorderLevel", label: "Reorder level", names: ["reorder level", "min qty", "minimum stock", "min stock", "reorder"] },
    { key: "standardCost", label: "Standard cost", names: ["standard cost", "cost", "rate", "purchase rate", "std cost", "cost price"] },
  ],
  customers: [
    { key: "name", label: "Customer name", required: true, names: ["customer name", "party name", "ledger name", "name", "customer", "company name"] },
    { key: "gstin", label: "GSTIN", names: ["gstin", "gstin/uin", "gst no", "gst number", "gst registration"] },
    { key: "state", label: "State", names: ["state", "state name"] },
    { key: "city", label: "City", names: ["city", "town", "place"] },
    { key: "contact", label: "Contact person", names: ["contact person", "contact", "contact name"] },
    { key: "phone", label: "Mobile", names: ["mobile", "phone", "mobile no", "phone number", "contact no"] },
    { key: "creditLimit", label: "Credit limit", names: ["credit limit"] },
    { key: "paymentTermsDays", label: "Payment terms (days)", names: ["payment terms", "credit period", "credit days", "terms"] },
  ],
  vendors: [
    { key: "name", label: "Vendor name", required: true, names: ["vendor name", "supplier name", "party name", "ledger name", "name", "vendor", "supplier"] },
    { key: "gstin", label: "GSTIN", names: ["gstin", "gstin/uin", "gst no", "gst number", "gst registration"] },
    { key: "state", label: "State", names: ["state", "state name"] },
    { key: "city", label: "City", names: ["city", "town", "place"] },
    { key: "contact", label: "Contact person", names: ["contact person", "contact", "contact name"] },
    { key: "phone", label: "Mobile", names: ["mobile", "phone", "mobile no", "phone number", "contact no"] },
    { key: "msme", label: "MSME (Udyam no.)", names: ["msme", "udyam", "msme reg no", "udyam no", "msme number"] },
    { key: "paymentTermsDays", label: "Payment terms (days)", names: ["payment terms", "credit period", "credit days", "terms"] },
  ],
  opening: [
    { key: "code", label: "Item code", required: true, names: ["item code", "code", "part no", "sku", "stock item code", "item name", "name of item"] },
    { key: "warehouse", label: "Warehouse", required: true, names: ["warehouse", "godown", "store", "location"] },
    { key: "batch", label: "Batch", names: ["batch", "batch no", "lot", "lot no"] },
    { key: "qty", label: "Quantity", required: true, names: ["quantity", "qty", "closing qty", "closing balance", "opening qty", "stock"] },
    { key: "unitCost", label: "Unit cost", names: ["unit cost", "rate", "closing rate", "cost", "opening rate"] },
  ],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();

/** Share of letter pairs in common, 0 to 1 (Dice). */
export function similarity(a: string, b: string) {
  const x = norm(a).replace(/ /g, "");
  const y = norm(b).replace(/ /g, "");
  if (x === y) return x ? 1 : 0;
  if (x.length < 2 || y.length < 2) return 0;
  const pairs = new Map<string, number>();
  for (let i = 0; i < x.length - 1; i++) pairs.set(x.slice(i, i + 2), (pairs.get(x.slice(i, i + 2)) ?? 0) + 1);
  let hit = 0;
  for (let i = 0; i < y.length - 1; i++) {
    const n = pairs.get(y.slice(i, i + 2)) ?? 0;
    if (n) { hit++; pairs.set(y.slice(i, i + 2), n - 1); }
  }
  return (2 * hit) / (x.length + y.length - 2);
}

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const looksLike: Record<string, (v: string) => boolean> = {
  gstin: (v) => GSTIN_RE.test(v.toUpperCase()),
  hsn: (v) => /^\d{4}(\d{2}){0,2}$/.test(v),
  phone: (v) => /^(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}$/.test(v),
  msme: (v) => /^UDYAM-/i.test(v),
};

/** Best field for each column, with a confidence out of 100. Each field is used at most once. */
export function suggestMapping(entity: Entity, headers: string[], rows: string[][]) {
  const scores: { col: number; field: string; score: number }[] = [];
  headers.forEach((h, col) => {
    const sample = rows.slice(0, 50).map((r) => (r[col] ?? "").trim()).filter(Boolean);
    for (const f of FIELDS[entity]) {
      let score = Math.max(...f.names.map((n) => (norm(n) === norm(h) ? 1 : similarity(n, h) * 0.9)));
      const test = looksLike[f.key];
      if (test && sample.length) {
        const share = sample.filter(test).length / sample.length;
        if (share > 0.7) score = Math.max(score, 0.75) + 0.1;
        else if (share < 0.2) score -= 0.25;
      }
      if (score >= 0.55) scores.push({ col, field: f.key, score: Math.min(0.99, score) });
    }
  });
  const out: { field: string; confidence: number }[] = headers.map(() => ({ field: "", confidence: 0 }));
  const used = new Set<string>();
  for (const s of scores.sort((a, b) => b.score - a.score)) {
    if (used.has(s.field) || out[s.col].field) continue;
    used.add(s.field);
    out[s.col] = { field: s.field, confidence: Math.round(s.score * 100) };
  }
  return out;
}

/** The header is the first row with at least two filled cells that looks most like field names. */
export function findHeader(entity: Entity, rows: string[][]) {
  let best = 0;
  let top = -1;
  rows.slice(0, 15).forEach((r, i) => {
    if (r.filter((c) => c?.trim()).length < 2) return;
    const score = r.reduce((a, c) => a + (FIELDS[entity].some((f) => f.names.some((n) => similarity(n, c ?? "") > 0.7)) ? 1 : 0), 0);
    if (score > top) { top = score; best = i; }
  });
  return best;
}

export const STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar",
  "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand",
  "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};
const stateCodeOf = (name: string) => {
  const best = Object.entries(STATES).map(([code, n]) => ({ code, s: similarity(n, name) })).sort((a, b) => b.s - a.s)[0];
  return best.s >= 0.7 ? best.code : "";
};
const UOMS: Record<string, string> = { kgs: "kg", kg: "kg", kilogram: "kg", nos: "nos", no: "nos", pcs: "nos", pc: "nos", piece: "nos", pieces: "nos", each: "nos", mtr: "m", mtrs: "m", metre: "m", meter: "m", m: "m", ltr: "L", ltrs: "L", litre: "L", l: "L", gm: "g", gms: "g", g: "g", ton: "t", tonne: "t", mt: "t", t: "t", set: "set", sets: "set", box: "box", roll: "roll", sheet: "sheet" };
const RATES = [0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

/** "1,180.50 Kgs" gives 1180.5; anything that is not one number gives NaN. */
export function toNumber(v: string) {
  const t = v.replace(/[₹,\s]/g, "").replace(/^(rs\.?|inr)/i, "").replace(/(%|days?|[a-z]+\.?|\/[a-z]+)$/i, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
const itemType = (v: string) => (/raw|steel|bar|sheet/i.test(v) ? "raw" : /finish|fg/i.test(v) ? "fg" : /wip|semi/i.test(v) ? "wip" : /consum|tool|oil|packing/i.test(v) ? "consumable" : "");

export function checkRows(entity: Entity, table: { row: number; data: Row }[], existing: Existing): Checked {
  const issues: Issue[] = [];
  const ready: Checked["ready"] = [];
  const seen = new Map<string, number>();
  let skipped = 0;
  const label = (k: string) => FIELDS[entity].find((f) => f.key === k)?.label ?? k;
  for (const { row, data: raw } of table) {
    const d: Row = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.trim()]));
    if (!Object.values(d).some(Boolean)) continue;
    let bad = false;
    const issue = (field: string, error: string, kind: Issue["kind"] = "error") => {
      issues.push({ row, field: label(field), value: raw[field] ?? "", error, kind });
      if (kind === "error") bad = true;
    };
    for (const f of FIELDS[entity]) if (f.required && !d[f.key]) issue(f.key, `${f.label} is missing`);
    const number = (k: string, fallback: string) => {
      if (!d[k]) { d[k] = fallback; return; }
      const n = toNumber(d[k]);
      if (!Number.isFinite(n) || (n < 0 && k !== "qty")) issue(k, "Not a valid number");
      else d[k] = String(n);
    };
    let existingId: string | undefined;
    let dup = "";
    if (entity === "items") {
      const code = d.code.toUpperCase().replace(/[\s_/.]+/g, "-").replace(/[^A-Z0-9-]/g, "");
      if (d.code && !code) issue("code", "Use letters, digits and hyphens");
      else if (code !== d.code) issue("code", `Will be saved as ${code}`, "warning");
      d.code = code;
      dup = code;
      existingId = existing.items.find((i) => i.code === code)?.id;
      const uom = UOMS[norm(d.uom)];
      if (d.uom && !uom) issue("uom", "Unknown unit, kept as it is", "warning");
      d.uom = uom ?? d.uom;
      if (d.hsn && !/^\d{4}(\d{2}){0,2}$/.test(d.hsn)) issue("hsn", "HSN must be 4, 6 or 8 digits");
      if (!d.gstRate) issue("gstRate", "No GST rate, 18% will be used", "warning");
      number("gstRate", "18");
      // Excel stores a cell formatted as 18% as 0.18.
      if (/^0?\.\d+$/.test((raw.gstRate ?? "").trim()) && RATES.includes(Number(d.gstRate) * 100) && !RATES.includes(Number(d.gstRate))) d.gstRate = String(Math.round(Number(d.gstRate) * 10000) / 100);
      if (Number.isFinite(Number(d.gstRate)) && !RATES.includes(Number(d.gstRate))) issue("gstRate", "Not a GST rate in use");
      number("reorderLevel", "0");
      number("standardCost", "0");
      const type = itemType(d.type ?? "");
      if (!type) issue("type", "Item type not clear, raw material will be used", "warning");
      d.category = d.type || "Raw material";
      d.type = type || "raw";
      const near = existingId ? undefined : existing.items.find((i) => similarity(i.name, d.name) > 0.9);
      if (near) issue("name", `Very close to ${near.code} · ${near.name}. Check it is not a duplicate`, "warning");
    } else if (entity === "opening") {
      const wanted = d.code.toUpperCase();
      const item = existing.items.find((i) => i.code.toUpperCase() === wanted) ?? existing.items.find((i) => norm(i.name) === norm(d.code));
      if (d.code && !item) issue("code", "Item not found. Import items first");
      d.itemId = item?.id ?? "";
      const wh = existing.warehouses.find((w) => [w.code, w.name].some((x) => norm(x) === norm(d.warehouse))) ??
        existing.warehouses.map((w) => ({ w, s: similarity(w.name, d.warehouse) })).filter((x) => x.s > 0.75).sort((a, b) => b.s - a.s)[0]?.w;
      if (d.warehouse && !wh) issue("warehouse", "Warehouse not found. Add it in Inventory first");
      else if (wh && norm(wh.name) !== norm(d.warehouse) && norm(wh.code) !== norm(d.warehouse)) issue("warehouse", `Matched to ${wh.name}`, "warning");
      d.warehouseId = wh?.id ?? "";
      d.batch ||= "OPENING";
      number("qty", "0");
      number("unitCost", "0");
      if (!bad && Number(d.qty) <= 0) issue("qty", "Quantity must be more than zero");
      if (Number(d.unitCost) === 0) issue("unitCost", "No cost: this stock will be valued at ₹0", "warning");
      dup = `${d.itemId}|${d.warehouseId}|${d.batch}`;
    } else {
      d.gstin = (d.gstin ?? "").toUpperCase().replace(/\s/g, "");
      if (d.gstin && !GSTIN_RE.test(d.gstin)) issue("gstin", d.gstin.length === 15 ? "Not a valid GSTIN" : "GSTIN must be 15 characters");
      const fromName = d.state ? stateCodeOf(d.state) : "";
      const code = GSTIN_RE.test(d.gstin) ? d.gstin.slice(0, 2) : fromName;
      if (!STATES[code]) issue("state", "State is needed when there is no GSTIN");
      else if (fromName && fromName !== code) issue("state", `GSTIN is from ${STATES[code]}, but the state says ${d.state}`);
      d.stateCode = code;
      d.state = STATES[code] ?? "";
      number("paymentTermsDays", "30");
      if (entity === "customers" && d.creditLimit) number("creditLimit", "");
      const list = existing[entity];
      dup = d.gstin || norm(d.name);
      existingId = (d.gstin ? list.find((p) => p.gstin === d.gstin) : undefined)?.id ?? list.find((p) => norm(p.name) === norm(d.name) && (!p.gstin || !d.gstin))?.id;
      const near = existingId ? undefined : list.find((p) => similarity(p.name, d.name) > 0.9);
      if (near) issue("name", `Very close to ${near.name}. Check it is not a duplicate`, "warning");
    }
    if (dup && seen.has(dup)) issue(entity === "items" || entity === "opening" ? "code" : d.gstin ? "gstin" : "name", `Same as row ${seen.get(dup)}`);
    else if (dup) seen.set(dup, row);
    if (bad) skipped++;
    else ready.push({ row, data: d, existingId });
  }
  return { ready, issues, skipped };
}

/** Rows from a Tally "List of Accounts" or "Stock Summary" XML export, as a table with headings. */
export function readTallyXml(entity: Entity, text: string): string[][] {
  // Tally writes control characters as entities (&#4;) that XML does not allow.
  const doc = new DOMParser().parseFromString(text.replace(/&#(?:x0*(?:[0-8bcef]|1[0-9a-f])|0*(?:[0-8]|1[124-9]|2\d|3[01]));/gi, ""), "text/xml");
  if (doc.querySelector("parsererror")) throw new Error("This is not a valid Tally XML file");
  const all = (root: Document | Element, tag: string) => [...root.getElementsByTagName(tag)];
  const get = (el: Element, ...tags: string[]) => {
    for (const t of tags) {
      const v = all(el, t).map((x) => x.textContent?.trim() ?? "").find(Boolean);
      if (v) return v;
    }
    return "";
  };
  const nameOf = (el: Element) => el.getAttribute("NAME") || get(el, "NAME");
  if (entity === "items") {
    return [["Item code", "Item name", "Unit", "HSN", "GST rate", "Stock group", "Rate"], ...all(doc, "STOCKITEM").map((s) => {
      const names = all(s, "NAME").map((n) => n.textContent?.trim() ?? "").filter(Boolean);
      const name = nameOf(s);
      return [get(s, "PARTNUMBER") || names.find((n) => n !== name) || name, name, get(s, "BASEUNITS"), get(s, "HSNCODE"), get(s, "GSTRATE", "TAXRATE"), get(s, "PARENT"), get(s, "OPENINGRATE", "STANDARDCOST")];
    })];
  }
  if (entity === "opening") {
    const rows = all(doc, "STOCKITEM").flatMap((s) => {
      const batches = all(s, "BATCHALLOCATIONS.LIST");
      const line = (el: Element) => [nameOf(s), get(el, "GODOWNNAME") || "Main Location", get(el, "BATCHNAME").replace(/^Primary Batch$/i, ""), get(el, "OPENINGBALANCE"), get(el, "OPENINGRATE").replace(/\/.*$/, "")];
      return batches.length ? batches.map(line) : [line(s)];
    });
    return [["Item code", "Godown", "Batch", "Quantity", "Rate"], ...rows.filter((r) => r[3])];
  }
  const group = entity === "customers" ? /sundry debtors/i : /sundry creditors/i;
  const parents = new Map(all(doc, "GROUP").map((g) => [nameOf(g), get(g, "PARENT")]));
  const under = (name: string, depth = 0): boolean => group.test(name) || (depth < 10 && parents.has(name) && under(parents.get(name)!, depth + 1));
  return [["Party name", "GSTIN", "State", "Contact person", "Mobile", "Credit limit", "Credit period"], ...all(doc, "LEDGER").filter((l) => under(get(l, "PARENT"))).map((l) =>
    [nameOf(l), get(l, "PARTYGSTIN", "GSTIN"), get(l, "LEDSTATENAME", "STATENAME", "STATE"), get(l, "LEDGERCONTACT"), get(l, "LEDGERMOBILE", "LEDGERPHONE"), get(l, "CREDITLIMIT").replace(/^-/, ""), get(l, "BILLCREDITPERIOD")])];
}
