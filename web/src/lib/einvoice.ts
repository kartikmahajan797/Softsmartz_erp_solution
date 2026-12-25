import { STATES } from "@/lib/import";

/*
 * JSON files for the government portals, for companies without a GST provider (GSP): upload the file on
 * the e-invoice or e-way bill portal, then record the number it gives back. Field names follow the NIC
 * e-invoice schema 1.1 and the e-way bill bulk format; the portal checks the file when it is uploaded.
 */

export interface GstParty { gstin: string; name: string; address: string; city: string; pincode: string; stateCode: string }
export interface GstLine { name: string; hsn: string; qty: number; uom: string; rate: number; discountPct: number; gstRate: number }
export interface GstDoc { number: string; date: string; seller: GstParty; buyer: GstParty; lines: GstLine[] }

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const UQC: Record<string, string> = { kg: "KGS", nos: "NOS", pcs: "PCS", m: "MTR", l: "LTR", g: "GMS", t: "MTS", set: "SET", box: "BOX", roll: "ROL" };
const uqc = (u: string) => UQC[u.toLowerCase()] ?? "OTH";

/** What must be filled in before the portal will accept the document. */
export function missingDetails(d: GstDoc, kind: "einvoice" | "eway" = "einvoice") {
  const out: string[] = [];
  for (const [who, p] of [["Your company", d.seller], ["Customer", d.buyer]] as const) {
    if (!p.gstin && !(kind === "eway" && who === "Customer")) out.push(`${who}: GSTIN`);
    if (p.address.trim().length < 3) out.push(`${who}: address`);
    if (p.city.trim().length < 3) out.push(`${who}: city`);
    if (!/^[1-9]\d{5}$/.test(p.pincode)) out.push(`${who}: PIN code`);
  }
  if (d.number.length > 16) out.push("Document number is longer than 16 characters");
  d.lines.forEach((l) => { if (!/^\d{4}(\d{2}){0,2}$/.test(l.hsn)) out.push(`${l.name}: HSN code`); });
  return out;
}

function amounts(d: GstDoc) {
  const inter = d.seller.stateCode !== d.buyer.stateCode;
  const lines = d.lines.map((l) => {
    const gross = r2(l.qty * l.rate);
    const discount = r2((gross * l.discountPct) / 100);
    const taxable = r2(gross - discount);
    const tax = (taxable * l.gstRate) / 100;
    const igst = inter ? r2(tax) : 0;
    const cgst = inter ? 0 : r2(tax / 2);
    return { ...l, gross, discount, taxable, igst, cgst, sgst: cgst, total: r2(taxable + igst + cgst * 2) };
  });
  const sum = (k: "taxable" | "igst" | "cgst" | "sgst" | "total") => r2(lines.reduce((a, l) => a + l[k], 0));
  const total = Math.round(sum("total"));
  return { lines, taxable: sum("taxable"), igst: sum("igst"), cgst: sum("cgst"), sgst: sum("sgst"), total, round: r2(total - sum("total")) };
}

export function einvoiceJson(d: GstDoc) {
  const a = amounts(d);
  const side = (p: GstParty) => ({ Gstin: p.gstin, LglNm: p.name.slice(0, 100), Addr1: p.address.trim().slice(0, 100), Loc: p.city.trim().slice(0, 50), Pin: Number(p.pincode), Stcd: p.stateCode });
  return [{
    Version: "1.1",
    TranDtls: { TaxSch: "GST", SupTyp: "B2B", RegRev: "N", IgstOnIntra: "N" },
    DocDtls: { Typ: "INV", No: d.number, Dt: dmy(d.date) },
    SellerDtls: side(d.seller),
    BuyerDtls: { ...side(d.buyer), Pos: d.buyer.stateCode },
    ItemList: a.lines.map((l, i) => ({
      SlNo: String(i + 1), PrdDesc: l.name.slice(0, 300), IsServc: l.hsn.startsWith("99") ? "Y" : "N", HsnCd: l.hsn, Qty: r2(l.qty), Unit: uqc(l.uom), UnitPrice: r2(l.rate),
      TotAmt: l.gross, Discount: l.discount, AssAmt: l.taxable, GstRt: l.gstRate, IgstAmt: l.igst, CgstAmt: l.cgst, SgstAmt: l.sgst, TotItemVal: l.total,
    })),
    ValDtls: { AssVal: a.taxable, CgstVal: a.cgst, SgstVal: a.sgst, IgstVal: a.igst, RndOffAmt: a.round, TotInvVal: a.total },
  }];
}

export function ewayJson(d: GstDoc, t: { vehicle: string; distanceKm: number; jobWork?: boolean }) {
  const a = amounts(d);
  return {
    version: "1.0.0621",
    billLists: [{
      userGstin: d.seller.gstin, supplyType: "O", subSupplyType: t.jobWork ? 4 : 1, subSupplyDesc: "", docType: t.jobWork ? "CHL" : "INV", docNo: d.number, docDate: dmy(d.date), transType: 1,
      fromGstin: d.seller.gstin, fromTrdName: d.seller.name, fromAddr1: d.seller.address, fromAddr2: "", fromPlace: d.seller.city, fromPincode: Number(d.seller.pincode), fromStateCode: Number(d.seller.stateCode), actualFromStateCode: Number(d.seller.stateCode),
      toGstin: d.buyer.gstin || "URP", toTrdName: d.buyer.name, toAddr1: d.buyer.address, toAddr2: "", toPlace: d.buyer.city, toPincode: Number(d.buyer.pincode), toStateCode: Number(d.buyer.stateCode), actualToStateCode: Number(d.buyer.stateCode),
      totalValue: a.taxable, cgstValue: a.cgst, sgstValue: a.sgst, igstValue: a.igst, cessValue: 0, TotNonAdvolVal: 0, OthValue: a.round, totInvValue: a.total,
      transMode: 1, transDistance: Math.round(t.distanceKm), transporterName: "", transporterId: "", transDocNo: "", transDocDate: "", vehicleNo: t.vehicle.replace(/[^A-Za-z0-9]/g, "").toUpperCase(), vehicleType: "R",
      mainHsnCode: Number(a.lines[0]?.hsn ?? 0),
      itemList: a.lines.map((l, i) => ({ itemNo: i + 1, productName: l.name.slice(0, 100), productDesc: l.name.slice(0, 100), hsnCode: Number(l.hsn), quantity: r2(l.qty), qtyUnit: uqc(l.uom), taxableAmount: l.taxable, sgstRate: l.igst ? 0 : l.gstRate / 2, cgstRate: l.igst ? 0 : l.gstRate / 2, igstRate: l.igst ? l.gstRate : 0, cessRate: 0, cessNonAdvol: 0 })),
    }],
  };
}

/** One day for every 200 km or part of it. */
export const ewayDays = (km: number) => Math.max(1, Math.ceil(km / 200));
export const stateLabel = (code: string) => STATES[code] ?? code;
