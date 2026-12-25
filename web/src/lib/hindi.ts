"use client";

import * as React from "react";
import { useApp } from "@/lib/store/app";

/*
 * Hindi for the office screens. Shared parts (menus, buttons, table headings, form labels, badges,
 * tabs) look their English text up here, so a phrase added once shows in Hindi everywhere. Text that
 * is not listed stays in English. The shop-floor terminal has its own list in components/shopfloor/i18n.ts.
 */
const HI: Record<string, string> = {
  // Menus
  Dashboard: "डैशबोर्ड", Sales: "बिक्री", Purchase: "खरीद", Inventory: "स्टॉक", Manufacturing: "उत्पादन", "Job-work": "जॉब-वर्क", People: "कर्मचारी", "Finance & GST": "वित्त और GST", Reports: "रिपोर्ट", "AI Agents": "AI एजेंट", Approvals: "मंज़ूरी", Admin: "एडमिन", Settings: "सेटिंग्स",
  Quotations: "कोटेशन", "Sales orders": "बिक्री ऑर्डर", "Delivery challans": "डिलीवरी चालान", "Sales returns": "बिक्री वापसी", Customers: "ग्राहक", "Price lists": "मूल्य सूची", Requisitions: "खरीद मांग", RFQs: "RFQ", "Purchase orders": "खरीद ऑर्डर", "Goods receipts (GRN)": "माल प्राप्ति (GRN)", "Purchase bills": "खरीद बिल", "Purchase returns": "खरीद वापसी", Vendors: "विक्रेता",
  "Stock overview": "स्टॉक सारांश", "Stock ledger": "स्टॉक लेजर", "Transfers & adjustments": "ट्रांसफ़र और समायोजन", "Stock counts": "स्टॉक गिनती", Items: "आइटम", Warehouses: "गोदाम", "Production plans": "उत्पादन योजना", "Work orders": "वर्क ऑर्डर", "Job cards": "जॉब कार्ड", "Scrap & rework": "स्क्रैप और रीवर्क", "Sync exceptions": "सिंक समस्याएँ", "Operator terminal": "ऑपरेटर टर्मिनल", "Bills of materials": "सामग्री सूची (BOM)", "Work centres": "वर्क सेंटर",
  "Job-work challans": "जॉब-वर्क चालान", "ITC-04 report": "ITC-04 रिपोर्ट", Employees: "कर्मचारी सूची", Attendance: "हाज़िरी", "Shift roster": "शिफ़्ट रोस्टर", Leave: "छुट्टी", "Payroll inputs": "वेतन विवरण", Invoices: "इनवॉइस", "Credit & debit notes": "क्रेडिट और डेबिट नोट", "Receipts & payments": "प्राप्ति और भुगतान", "Receivables & payables": "लेनदारी और देनदारी", "e-Invoice & e-way bill": "ई-इनवॉइस और ई-वे बिल", "Tally export": "Tally एक्सपोर्ट", "All reports": "सभी रिपोर्ट", "Order profitability": "ऑर्डर मुनाफ़ा",
  "Admin home": "एडमिन होम", "Users & roles": "यूज़र और भूमिकाएँ", "Terminals & operators": "टर्मिनल और ऑपरेटर", "Support access": "सपोर्ट एक्सेस", "Audit log": "ऑडिट लॉग", "Plan & billing": "प्लान और बिलिंग", "Data export": "डेटा एक्सपोर्ट", Company: "कंपनी", "Financial year & locks": "वित्त वर्ष और लॉक", "Master data": "मास्टर डेटा", "Approval rules": "मंज़ूरी नियम", "Document templates": "दस्तावेज़ टेम्पलेट", Notifications: "सूचनाएँ", "Data import": "डेटा इम्पोर्ट",
  Orders: "ऑर्डर", Masters: "मास्टर", Stock: "स्टॉक", Planning: "योजना", "Shop floor": "शॉप फ़्लोर", Engineering: "इंजीनियरिंग", Billing: "बिलिंग", Workforce: "कार्यबल", Pay: "वेतन", Access: "एक्सेस", Subscription: "सब्सक्रिप्शन", Organisation: "संगठन", Configuration: "कॉन्फ़िगरेशन", Data: "डेटा", Overview: "सारांश",
  // Actions
  New: "नया", Save: "सेव करें", "Save changes": "बदलाव सेव करें", "Save draft": "ड्राफ़्ट सेव करें", Cancel: "रद्द करें", Close: "बंद करें", Edit: "बदलें", Delete: "हटाएँ", Add: "जोड़ें", "Add line": "लाइन जोड़ें", Discard: "छोड़ें", Back: "वापस", Continue: "आगे बढ़ें", Confirm: "पक्का करें", "Confirm order": "ऑर्डर पक्का करें", Approve: "मंज़ूर करें", Reject: "नामंज़ूर करें", Print: "प्रिंट", Export: "एक्सपोर्ट", Excel: "Excel", Download: "डाउनलोड", Search: "खोजें", Clear: "साफ़ करें", Filters: "फ़िल्टर", "Group by": "समूह बनाएँ", Post: "पोस्ट करें", "Post invoice": "इनवॉइस पोस्ट करें", "Post payment": "भुगतान पोस्ट करें", "Submit for approval": "मंज़ूरी के लिए भेजें", "Record payment": "भुगतान दर्ज करें", "Receive goods": "माल प्राप्त करें", "Create delivery": "डिलीवरी बनाएँ", "Create invoice": "इनवॉइस बनाएँ", "Issue challan": "चालान जारी करें", "Print challan": "चालान प्रिंट करें", "Receive processed goods": "तैयार माल प्राप्त करें", Issue: "जारी करें", Release: "रिलीज़ करें", Refresh: "रीफ़्रेश", "Sign out": "साइन आउट", "New order": "नया ऑर्डर", "New item": "नया आइटम", "New customer": "नया ग्राहक", "New vendor": "नया विक्रेता", "New rule": "नया नियम", "Save template": "टेम्पलेट सेव करें",
  "Sales order": "बिक्री ऑर्डर", "Purchase order": "खरीद ऑर्डर", "Work order": "वर्क ऑर्डर", "Job-work challan": "जॉब-वर्क चालान", Invoice: "इनवॉइस", Item: "आइटम",
  // Headings and labels
  Number: "नंबर", Date: "तारीख", Customer: "ग्राहक", Vendor: "विक्रेता", Party: "पार्टी", Status: "स्थिति", Amount: "राशि", Total: "कुल", Quantity: "मात्रा", Qty: "मात्रा", Rate: "दर", Value: "मूल्य", Discount: "छूट", Tax: "टैक्स", Taxable: "कर योग्य", Balance: "बकाया", Due: "देय", "Due date": "देय तारीख", "Order date": "ऑर्डर तारीख", "Delivery date": "डिलीवरी तारीख", Delivery: "डिलीवरी", Expected: "अपेक्षित", "Expected date": "अपेक्षित तारीख", "Payment terms (days)": "भुगतान अवधि (दिन)", Notes: "टिप्पणी", Reason: "कारण", Code: "कोड", "Item code": "आइटम कोड", Name: "नाम", "Legal name": "कानूनी नाम", "Trade name": "व्यापार नाम", Address: "पता", City: "शहर", State: "राज्य", "PIN code": "पिन कोड", Phone: "फ़ोन", Email: "ईमेल", "Contact person": "संपर्क व्यक्ति", Contact: "संपर्क", "Credit limit": "क्रेडिट सीमा", "Credit limit (₹)": "क्रेडिट सीमा (₹)", Category: "श्रेणी", Type: "प्रकार", Unit: "इकाई", UoM: "इकाई", Warehouse: "गोदाम", Batch: "बैच", "On hand": "मौजूद", Reserved: "आरक्षित", Free: "उपलब्ध", "Reorder level": "रीऑर्डर स्तर", "Unit cost": "प्रति इकाई लागत", Vehicle: "वाहन", "Vehicle number": "वाहन नंबर", "Distance (km)": "दूरी (किमी)", Document: "दस्तावेज़", User: "यूज़र", Module: "मॉड्यूल", Action: "कार्रवाई", Details: "विवरण", Time: "समय", Period: "अवधि", From: "से", To: "तक", Mode: "तरीका", Reference: "संदर्भ", Bank: "बैंक", Paid: "भुगतान हुआ", Received: "प्राप्त", Accepted: "स्वीकृत", Rejected: "नामंज़ूर", Ordered: "ऑर्डर किया", Delivered: "डिलीवर हुआ", Good: "सही", Progress: "प्रगति", Plan: "योजना", Operation: "ऑपरेशन", Operator: "ऑपरेटर", "Work centre": "वर्क सेंटर", Process: "प्रक्रिया", "Job-worker": "जॉब-वर्कर", Employee: "कर्मचारी", Department: "विभाग", Designation: "पद", Shift: "शिफ़्ट", Lines: "लाइनें", Summary: "सारांश", Payments: "भुगतान", Activity: "गतिविधि", Costing: "लागत", Margin: "मुनाफ़ा", Material: "सामग्री", Labour: "मज़दूरी", Overhead: "ओवरहेड", Scrap: "स्क्रैप",
  // Dashboard
  "Needs attention": "ध्यान दें", "Orders by due date": "तारीख के अनुसार ऑर्डर", "Low stock": "कम स्टॉक", "Receivables ageing": "बकाया की अवधि", "Recent activity": "हाल की गतिविधि", "Pending orders": "बाकी ऑर्डर", "Below reorder level": "रीऑर्डर स्तर से कम", "Waiting for you": "आपकी मंज़ूरी बाकी", Machines: "मशीनें", "Work centres · open job cards": "वर्क सेंटर · खुले जॉब कार्ड", "Produced today": "आज का उत्पादन", "Dispatched today": "आज की डिस्पैच", "Cash in / out today": "आज की नकद आवक / जावक",
  "Open orders": "खुले ऑर्डर", "Due in 7 days": "7 दिन में देय", Administration: "प्रशासन", "Late from vendor": "विक्रेता से देरी", "e-Way bill": "ई-वे बिल",
  // Statuses
  Draft: "ड्राफ़्ट", "Pending approval": "मंज़ूरी बाकी", "Waiting approval": "मंज़ूरी बाकी", Approved: "मंज़ूर", Confirmed: "पक्का", "Partly delivered": "आंशिक डिलीवरी", "Partly received": "आंशिक प्राप्त", Closed: "बंद", Cancelled: "रद्द", Posted: "पोस्ट हुआ", Unpaid: "भुगतान बाकी", "Partly paid": "आंशिक भुगतान", Overdue: "समय निकल गया", Released: "रिलीज़", "In progress": "जारी", Completed: "पूरा", Running: "चालू", Idle: "खाली", Down: "बंद पड़ी", Paused: "रुका हुआ", Open: "खुला", Issued: "जारी", Active: "सक्रिय", Inactive: "निष्क्रिय", Sent: "भेजा गया", Late: "देर से", All: "सभी", Today: "आज", Yesterday: "कल", "Last 7 days": "पिछले 7 दिन",
};

export const toHindi = (text: string) => HI[text.trim()] ?? text;

/** Translates plain text inside a node when Hindi is on; anything else is returned as it is. */
export function useTr() {
  const hi = useApp((s) => s.lang === "hi");
  return React.useCallback((node: React.ReactNode): React.ReactNode => {
    if (!hi) return node;
    if (typeof node === "string") {
      const found = HI[node.trim()];
      return found ? node.replace(node.trim(), () => found) : node;
    }
    if (Array.isArray(node) && node.some((n) => typeof n === "string" && HI[n.trim()])) return React.Children.map(node, (n) => (typeof n === "string" ? toHindi(n) : n));
    return node;
  }, [hi]);
}
