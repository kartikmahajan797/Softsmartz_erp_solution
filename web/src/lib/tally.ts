import type { Invoice, Note, Payment } from "@/lib/store/finance";
import type { PurchaseBill } from "@/lib/store/purchase";

/*
 * Tally import XML from the company's own records. Tally writes debits as negative amounts with
 * ISDEEMEDPOSITIVE = Yes, and credits as positive ones; every voucher must add up to zero.
 */

export interface TallyParty { id: string; name: string; gstin: string; state: string; type: string[] }
export interface TallyItem { id: string; name: string; code: string; uom: string; hsn: string; gstRate: number }
interface Totals { taxable: number; cgst: number; sgst: number; igst: number; total: number }
export interface TallyData {
  company: string; from: string; to: string;
  invoices: Invoice[]; notes: Note[]; payments: Payment[]; bills: PurchaseBill[];
  parties: TallyParty[]; items: TallyItem[]; homeState: string;
  invoiceTotals: (i: Invoice) => Totals; billTotals: (b: PurchaseBill) => Totals;
}
export interface Voucher { type: string; number: string; date: string; party: string; narration: string; ref?: string; entries: { ledger: string; debit: number; bills?: { name: string; kind: "New Ref" | "Agst Ref" | "On Account"; amount: number }[] }[] }

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r2 = (n: number) => Math.round(n * 100) / 100;
const amt = (debit: number) => (-r2(debit)).toFixed(2).replace(/^-0\.00$/, "0.00");
const bank = (p: Payment) => (p.mode === "Cash" ? "Cash" : p.bank.replace(/\s*[·•]+\s*/g, " ").trim());

export function buildVouchers(d: TallyData): Voucher[] {
  const party = (id: string) => d.parties.find((p) => p.id === id)?.name ?? "Unknown party";
  const inside = (date: string) => date >= d.from && date <= d.to;
  const out: Voucher[] = [];
  /** `side` 1: party debited (sale); -1: party credited (purchase). The rounding line makes it balance. */
  const trade = (v: Omit<Voucher, "entries">, side: 1 | -1, ledger: string, tax: "Output" | "Input", t: Totals, bills: Voucher["entries"][0]["bills"]) => {
    const entries: Voucher["entries"] = [{ ledger: v.party, debit: side * r2(t.total), bills }, { ledger, debit: -side * r2(t.taxable) }];
    for (const [k, n] of [["CGST", t.cgst], ["SGST", t.sgst], ["IGST", t.igst]] as const) if (r2(n)) entries.push({ ledger: `${tax} ${k}`, debit: -side * r2(n) });
    const off = r2(entries.reduce((a, e) => a + e.debit, 0));
    if (off) entries.push({ ledger: "Round Off", debit: -off });
    out.push({ ...v, entries });
  };
  d.invoices.filter((i) => i.status === "posted" && inside(i.date)).forEach((i) => {
    const t = d.invoiceTotals(i);
    trade({ type: "Sales", number: i.number, date: i.date, party: party(i.customerId), narration: `${i.soNumber} ${i.dcNumber}`.trim(), ref: i.number }, 1, "Sales", "Output", t, [{ name: i.number, kind: "New Ref", amount: t.total }]);
  });
  d.bills.filter((b) => b.status === "posted" && inside(b.date)).forEach((b) => {
    const t = d.billTotals(b);
    trade({ type: "Purchase", number: b.number, date: b.date, party: party(b.vendorId), narration: `Vendor bill ${b.vendorBillNo}`, ref: b.vendorBillNo || b.number }, -1, "Purchase", "Input", t, [{ name: b.number, kind: "New Ref", amount: t.total }]);
  });
  d.notes.filter((n) => n.status === "posted" && inside(n.date)).forEach((n) => {
    const p = d.parties.find((x) => x.id === n.partyId);
    const inter = !!p && p.state !== d.homeState;
    const total = r2(n.taxable + n.gst);
    const half = r2(n.gst / 2);
    trade({ type: n.type === "credit" ? "Credit Note" : "Debit Note", number: n.number, date: n.date, party: party(n.partyId), narration: `${n.reason} against ${n.invoiceNumber}`, ref: n.invoiceNumber },
      n.type === "credit" ? -1 : 1, "Sales", "Output", { taxable: n.taxable, cgst: inter ? 0 : half, sgst: inter ? 0 : r2(n.gst - half), igst: inter ? n.gst : 0, total }, [{ name: n.invoiceNumber, kind: "Agst Ref", amount: total }]);
  });
  d.payments.filter((p) => p.status === "posted" && inside(p.date)).forEach((p) => {
    const side = p.kind === "receipt" ? -1 : 1;
    const used = r2(p.allocations.reduce((a, x) => a + x.amount, 0));
    const bills = p.allocations.map((a) => ({ name: a.doc, kind: "Agst Ref" as const, amount: a.amount }));
    out.push({
      type: p.kind === "receipt" ? "Receipt" : "Payment", number: p.number, date: p.date, party: party(p.partyId), narration: `${p.mode} ${p.reference}`.trim(),
      entries: [
        { ledger: party(p.partyId), debit: side * r2(p.amount), bills: r2(p.amount) > used ? [...bills, { name: "", kind: "On Account" as const, amount: r2(p.amount - used) }] : bills },
        { ledger: bank(p), debit: -side * r2(p.amount) },
      ],
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
}

const envelope = (report: string, company: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY><IMPORTDATA>
  <REQUESTDESC><REPORTNAME>${report}</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
  <REQUESTDATA>
${body}
  </REQUESTDATA>
 </IMPORTDATA></BODY>
</ENVELOPE>
`;
const message = (xml: string) => `   <TALLYMESSAGE xmlns:UDF="TallyUDF">${xml}</TALLYMESSAGE>`;

export function vouchersXml(d: TallyData) {
  const vouchers = buildVouchers(d);
  const body = vouchers.map((v) => {
    const date = v.date.replace(/-/g, "");
    const entries = v.entries.map((e) => {
      const bills = (e.bills ?? []).map((b) => `<BILLALLOCATIONS.LIST>${b.name ? `<NAME>${esc(b.name)}</NAME>` : ""}<BILLTYPE>${b.kind}</BILLTYPE><AMOUNT>${amt(Math.sign(e.debit) * b.amount)}</AMOUNT></BILLALLOCATIONS.LIST>`).join("");
      return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(e.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${e.debit > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${amt(e.debit)}</AMOUNT>${bills}</ALLLEDGERENTRIES.LIST>`;
    }).join("");
    return message(`<VOUCHER VCHTYPE="${v.type}" ACTION="Create"><DATE>${date}</DATE><EFFECTIVEDATE>${date}</EFFECTIVEDATE><VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>${v.ref ? `<REFERENCE>${esc(v.ref)}</REFERENCE>` : ""}<PARTYLEDGERNAME>${esc(v.party)}</PARTYLEDGERNAME><NARRATION>${esc(v.narration)}</NARRATION>${entries}</VOUCHER>`);
  });
  return { xml: envelope("Vouchers", d.company, body.join("\n")), count: vouchers.length };
}

export function mastersXml(d: TallyData) {
  const ledger = (name: string, parent: string, extra = "") => message(`<LEDGER NAME="${esc(name)}" ACTION="Create"><NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST><PARENT>${parent}</PARENT>${extra}</LEDGER>`);
  const tax = (name: string, head: string) => ledger(name, "Duties &amp; Taxes", `<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${head}</GSTDUTYHEAD>`);
  const banks = [...new Set(d.payments.map(bank))].filter((b) => b !== "Cash");
  const units = [...new Set(d.items.map((i) => i.uom))];
  const rows = [
    ledger("Sales", "Sales Accounts"), ledger("Purchase", "Purchase Accounts"), ledger("Round Off", "Indirect Expenses"),
    ...["Output", "Input"].flatMap((s) => [tax(`${s} CGST`, "CGST"), tax(`${s} SGST`, "SGST/UTGST"), tax(`${s} IGST`, "IGST")]),
    ...banks.map((b) => ledger(b, "Bank Accounts")),
    ...d.parties.map((p) => ledger(p.name, p.type.includes("customer") ? "Sundry Debtors" : "Sundry Creditors",
      `<ISBILLWISEON>Yes</ISBILLWISEON><COUNTRYNAME>India</COUNTRYNAME><LEDSTATENAME>${esc(p.state)}</LEDSTATENAME><GSTREGISTRATIONTYPE>${p.gstin ? "Regular" : "Unregistered"}</GSTREGISTRATIONTYPE>${p.gstin ? `<PARTYGSTIN>${esc(p.gstin)}</PARTYGSTIN>` : ""}`)),
    ...units.map((u) => message(`<UNIT NAME="${esc(u)}" ACTION="Create"><NAME>${esc(u)}</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT>`)),
    ...d.items.map((i) => message(`<STOCKITEM NAME="${esc(i.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(i.name)}</NAME><NAME>${esc(i.code)}</NAME></NAME.LIST><BASEUNITS>${esc(i.uom)}</BASEUNITS><GSTAPPLICABLE>Applicable</GSTAPPLICABLE><HSNCODE>${esc(i.hsn)}</HSNCODE></STOCKITEM>`)),
  ];
  return { xml: envelope("All Masters", d.company, rows.join("\n")), count: rows.length };
}
