"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { toast } from "sonner";
import { company } from "@/lib/data/masters";
import { localDateTime } from "@/lib/platform-clock";
import { tenantApi } from "@/lib/tenant-sync";

/*
 * AI Agents: voice agents that answer enquiry calls and call customers/vendors,
 * and automation agents that run ERP tasks. Demo sign-ins get sample data. A signed-in company gets its
 * own records from the API (api/src/tenant-ai.controller.ts), which does the calling and the AI work.
 */

export type AgentKind = "voice_inbound" | "voice_outbound" | "automation";
export type AgentStatus = "live" | "paused" | "draft";
export type Lang = "en" | "hi" | "mr" | "hinglish";

export const LANG_LABEL: Record<Lang, string> = { en: "English", hi: "Hindi", mr: "Marathi", hinglish: "Hinglish" };
export const KIND_LABEL: Record<AgentKind, string> = {
  voice_inbound: "Inbound calls",
  voice_outbound: "Outbound calls",
  automation: "ERP automation",
};

export interface AgentTool {
  key: string;
  label: string;
  desc: string;
}

/** ERP actions an agent may be allowed to take. */
export const AGENT_TOOLS: AgentTool[] = [
  { key: "lookup_order", label: "Look up order status", desc: "Read sales orders, work orders and dispatch status" },
  { key: "lookup_invoice", label: "Look up invoices & balance", desc: "Read outstanding invoices and ageing" },
  { key: "lookup_stock", label: "Check stock & lead time", desc: "Read stock on hand and standard lead times" },
  { key: "create_lead", label: "Create enquiry / lead", desc: "Create an enquiry in the AI enquiry inbox" },
  { key: "draft_quotation", label: "Draft quotation", desc: "Draft a quotation from the price list (needs approval)" },
  { key: "record_ptp", label: "Record promise-to-pay", desc: "Log a promised payment date against an invoice" },
  { key: "send_whatsapp", label: "Send WhatsApp message", desc: "Send approved WhatsApp templates" },
  { key: "create_pr", label: "Raise purchase requisition", desc: "Create purchase requisitions for low stock" },
  { key: "update_order", label: "Update order notes & dates", desc: "Add notes and revised dates on orders" },
  { key: "transfer_call", label: "Transfer to a person", desc: "Warm-transfer the call to the escalation contact" },
  { key: "schedule_callback", label: "Schedule callback", desc: "Book a callback slot within calling hours" },
  { key: "match_bill", label: "Match bills to PO & GRN", desc: "Run 3-way match and flag mismatches" },
];

export interface AiAgent {
  id: string;
  name: string;
  kind: AgentKind;
  status: AgentStatus;
  description: string;
  /** Voice agents */
  voice?: string;
  languages: Lang[];
  persona: string;
  greeting?: string;
  instructions: string;
  tools: string[];
  guardrails: {
    maxDiscountPct?: number;
    approvalAbove?: number;
    maxAttempts?: number;
    callingHours?: { from: string; to: string };
    neverSay?: string;
  };
  escalateTo: string;
  phoneNumber?: string;
  stats: { today: number; week: number; successRate: number; avgHandleSec?: number; hoursSaved: number };
  lastActiveAt: string;
  owner: string;
}

export type CallStatus = "completed" | "missed" | "voicemail" | "transferred" | "failed" | "live";
export type CallOutcome = "lead" | "promise_to_pay" | "info_given" | "escalated" | "no_answer" | "complaint" | "callback" | "date_confirmed";
export type Sentiment = "positive" | "neutral" | "negative";

export const OUTCOME_LABEL: Record<CallOutcome, string> = {
  lead: "Enquiry captured",
  promise_to_pay: "Promise to pay",
  info_given: "Information given",
  escalated: "Escalated to staff",
  no_answer: "No answer",
  complaint: "Complaint logged",
  callback: "Callback booked",
  date_confirmed: "Date confirmed",
};

export interface TranscriptLine {
  from: "agent" | "customer" | "staff";
  at: number;
  text: string;
}

export interface AiCall {
  id: string;
  agentId: string;
  direction: "inbound" | "outbound";
  partyId?: string;
  name: string;
  company?: string;
  phone: string;
  startedAt: string;
  durationSec: number;
  status: CallStatus;
  outcome: CallOutcome;
  sentiment: Sentiment;
  language: Lang;
  summary: string;
  transcript: TranscriptLine[];
  extracted: { label: string; value: string }[];
  actions: { label: string; href?: string; status: "done" | "pending_approval" | "failed" }[];
  campaignId?: string;
  costInr: number;
}

export type EnquiryStatus = "new" | "qualified" | "quoted" | "won" | "lost";
export const ENQUIRY_STAGES: { key: EnquiryStatus; label: string }[] = [
  { key: "new", label: "New" },
  { key: "qualified", label: "Qualified" },
  { key: "quoted", label: "Quoted" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
];

export interface AiEnquiry {
  id: string;
  number: string;
  source: "call" | "whatsapp" | "email" | "web";
  callId?: string;
  company: string;
  contact: string;
  phone: string;
  email?: string;
  city: string;
  product: string;
  spec: string;
  qty: number;
  uom: string;
  targetPrice?: number;
  requiredBy: string;
  status: EnquiryStatus;
  score: number;
  aiNote: string;
  quotationNumber?: string;
  estValue: number;
  assignedTo: string;
  createdAt: string;
  lostReason?: string;
}

export type CampaignStatus = "running" | "scheduled" | "paused" | "completed" | "draft";
export type TargetStatus = "queued" | "calling" | "done" | "no_answer" | "failed" | "dnd" | "skipped";

export interface CampaignTarget {
  id: string;
  name: string;
  company: string;
  phone: string;
  ref: string;
  partyId?: string;
  amount?: number;
  status: TargetStatus;
  attempts: number;
  result?: string;
  callId?: string;
}

export interface AiCampaign {
  id: string;
  name: string;
  agentId: string;
  purpose: "payment" | "order_update" | "vendor" | "feedback";
  status: CampaignStatus;
  audience: string;
  startAt: string;
  window: { from: string; to: string };
  maxAttempts: number;
  createdBy: string;
  createdAt: string;
  targets: CampaignTarget[];
}

export const CAMPAIGN_PURPOSE_LABEL: Record<AiCampaign["purpose"], string> = {
  payment: "Payment reminders",
  order_update: "Order status updates",
  vendor: "Vendor follow-up",
  feedback: "Delivery feedback",
};

export interface AiAutomation {
  id: string;
  /** The server rule behind it. Only automations with one can run. */
  engine?: "reorder" | "bill_match" | "invoice_reminder" | "late_orders";
  agentId: string;
  name: string;
  trigger: { kind: "schedule" | "event"; label: string };
  conditions: string[];
  steps: string[];
  approval: "none" | "always" | "above_threshold";
  threshold?: number;
  enabled: boolean;
  runsToday: number;
  runsWeek: number;
  successRate: number;
  lastRunAt: string;
  nextRunAt?: string;
}

export type TaskStatus = "pending_approval" | "approved" | "rejected" | "done" | "failed" | "running";

export interface AiTask {
  id: string;
  agentId: string;
  automationId?: string;
  title: string;
  detail: string;
  kind: "quotation" | "purchase_requisition" | "reminder" | "order_update" | "bill_match" | "schedule" | "dispatch" | "callback";
  status: TaskStatus;
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
  docRef?: string;
  href?: string;
  amount?: number;
  confidence: number;
  reasoning: string[];
}

export interface AiSettings {
  numbers: { number: string; label: string; agentId: string; direction: "inbound" | "outbound" }[];
  callingWindow: { from: string; to: string };
  callingDays: string[];
  respectDnd: boolean;
  recordCalls: boolean;
  announceAi: boolean;
  maskPhoneNumbers: boolean;
  retentionDays: number;
  maxConcurrentCalls: number;
  monthlyMinutes: number;
  minutesUsed: number;
  monthlyBudget: number;
  spent: number;
  escalationPhone: string;
  escalationName: string;
  defaultLanguage: Lang;
  whatsappFallback: boolean;
  humanApprovalAbove: number;
}

/* ---------------- Sample data ---------------- */

const seedAgents: AiAgent[] = [
  {
    id: "ag_enquiry", name: "Enquiry Desk", kind: "voice_inbound", status: "live",
    description: "Answers calls on the sales line 24×7, understands the requirement and creates an enquiry.",
    voice: "Priya · warm, Indian English", languages: ["en", "hi", "hinglish", "mr"],
    persona: "Polite sales coordinator at Shakti Precision. Speaks simply, confirms numbers back, never promises prices.",
    greeting: "Namaste, Shakti Precision Components. Main Priya bol rahi hoon — aapki kya madad kar sakti hoon?",
    instructions: "Find out: company, contact person, part / drawing, material, quantity, required-by date and city.\nCheck stock and standard lead time before answering delivery questions.\nIf the caller asks for price, say a sales engineer will send a quotation within 4 working hours.\nCreate an enquiry for every genuine requirement. Transfer to a person if the caller insists or is an existing key account with a complaint.",
    tools: ["lookup_stock", "lookup_order", "create_lead", "transfer_call", "schedule_callback", "send_whatsapp"],
    guardrails: { callingHours: { from: "00:00", to: "23:59" }, neverSay: "Prices, discounts, competitor names" },
    escalateTo: "Neha Kulkarni (Sales)", phoneNumber: "+91 20 6712 4400",
    stats: { today: 23, week: 141, successRate: 87, avgHandleSec: 194, hoursSaved: 31 }, lastActiveAt: "2026-10-02T13:58:00", owner: "Neha Kulkarni",
  },
  {
    id: "ag_payment", name: "Payment Follow-up", kind: "voice_outbound", status: "live",
    description: "Calls customers with overdue invoices, records promise-to-pay dates and sends the ledger on WhatsApp.",
    voice: "Arjun · calm, Hindi / English", languages: ["hi", "en", "hinglish"],
    persona: "Courteous accounts executive. Firm but friendly; never threatens or mentions legal action.",
    greeting: "Namaskar, main Shakti Precision ke accounts se Arjun baat kar raha hoon. Kya main {contact} ji se baat kar sakta hoon?",
    instructions: "Confirm you are speaking to the right person before discussing amounts.\nMention invoice numbers, amounts and due dates exactly from the ERP.\nAsk for a payment date; if given, record a promise-to-pay. If disputed, log the reason and escalate to the accountant.\nOffer to resend the ledger or invoice copies on WhatsApp.",
    tools: ["lookup_invoice", "record_ptp", "send_whatsapp", "schedule_callback", "transfer_call"],
    guardrails: { maxAttempts: 3, callingHours: { from: "10:00", to: "18:30" }, neverSay: "Legal action, interest waivers" },
    escalateTo: "Meera Iyer (Accounts)", phoneNumber: "+91 20 6712 4410",
    stats: { today: 18, week: 96, successRate: 64, avgHandleSec: 142, hoursSaved: 19 }, lastActiveAt: "2026-10-02T14:02:00", owner: "Meera Iyer",
  },
  {
    id: "ag_order", name: "Order Status Caller", kind: "voice_outbound", status: "live",
    description: "Tells customers about dispatches and delays, and confirms revised delivery dates.",
    voice: "Priya · warm, Indian English", languages: ["en", "hi", "hinglish"],
    persona: "Helpful customer-service executive. Proactive about delays, gives the reason and the new date.",
    instructions: "Call when an order is dispatched (share vehicle and e-way bill) or when a work order slips past the promised date.\nFor delays, give the reason in one line and the revised date from the production plan; ask if the date works.\nIf the customer rejects the date, escalate to the plant manager.",
    tools: ["lookup_order", "update_order", "send_whatsapp", "transfer_call"],
    guardrails: { maxAttempts: 2, callingHours: { from: "09:30", to: "19:00" } },
    escalateTo: "Arjun Mehta (Plant)", phoneNumber: "+91 20 6712 4410",
    stats: { today: 9, week: 52, successRate: 91, avgHandleSec: 98, hoursSaved: 8 }, lastActiveAt: "2026-10-02T12:40:00", owner: "Arjun Mehta",
  },
  {
    id: "ag_vendor", name: "Vendor Follow-up", kind: "voice_outbound", status: "live",
    description: "Calls vendors and job-workers for PO delivery confirmations and pending challans.",
    voice: "Arjun · calm, Hindi / English", languages: ["hi", "mr", "en"],
    persona: "Purchase executive. Short, specific, asks for a committed date.",
    instructions: "Call vendors 2 days before a PO line is due and on the due date if no GRN.\nAsk for dispatch date, quantity and vehicle details. Update the PO expected date.\nFor job-workers, confirm material received and expected return date of the challan.",
    tools: ["lookup_order", "update_order", "send_whatsapp", "schedule_callback"],
    guardrails: { maxAttempts: 3, callingHours: { from: "10:00", to: "18:00" } },
    escalateTo: "Santosh Kale (Stores)",
    stats: { today: 6, week: 37, successRate: 78, avgHandleSec: 85, hoursSaved: 6 }, lastActiveAt: "2026-10-02T11:15:00", owner: "Santosh Kale",
  },
  {
    id: "ag_feedback", name: "Delivery Feedback", kind: "voice_outbound", status: "draft",
    description: "Calls customers 3 days after delivery to check quality and log complaints.",
    voice: "Priya · warm, Indian English", languages: ["en", "hi"],
    persona: "Quality coordinator. Short survey, records rejections with part number and quantity.",
    instructions: "Ask if material was received in good condition and passed incoming inspection.\nIf there is a rejection, capture part, quantity and defect, and create a complaint for the quality team.\nThank the customer; keep the call under 2 minutes.",
    tools: ["lookup_order", "send_whatsapp", "transfer_call"],
    guardrails: { maxAttempts: 1, callingHours: { from: "11:00", to: "17:00" } },
    escalateTo: "Prakash Deshmukh (Production)",
    stats: { today: 0, week: 0, successRate: 0, hoursSaved: 0 }, lastActiveAt: "", owner: "Prakash Deshmukh",
  },
  {
    id: "ag_quote", name: "Enquiry → Quotation", kind: "automation", status: "live",
    description: "Turns qualified enquiries into draft quotations using price lists, routings and past orders.",
    languages: ["en"], persona: "Estimator", instructions: "Price from the customer's price list first, then the default list. Estimate machining cost from routing hours for new parts. Always send for approval.",
    tools: ["lookup_stock", "draft_quotation", "send_whatsapp"],
    guardrails: { maxDiscountPct: 5, approvalAbove: 0 },
    escalateTo: "Neha Kulkarni (Sales)",
    stats: { today: 4, week: 21, successRate: 92, hoursSaved: 14 }, lastActiveAt: "2026-10-02T13:20:00", owner: "Neha Kulkarni",
  },
  {
    id: "ag_reorder", name: "Stock Reorder", kind: "automation", status: "live",
    description: "Watches reorder levels and open demand, and raises purchase requisitions with the preferred vendor.",
    languages: ["en"], persona: "Planner", instructions: "Run at 07:00 and 15:00. Requisition = max(reorder qty, shortfall for open work orders in next 14 days). Skip items with an open PO covering the shortfall.",
    tools: ["lookup_stock", "create_pr"],
    guardrails: { approvalAbove: 100000 },
    escalateTo: "Santosh Kale (Stores)",
    stats: { today: 3, week: 17, successRate: 100, hoursSaved: 9 }, lastActiveAt: "2026-10-02T07:00:00", owner: "Santosh Kale",
  },
  {
    id: "ag_invoice", name: "Invoice Chaser", kind: "automation", status: "live",
    description: "Sends WhatsApp reminders before and after due dates and hands hard cases to the Payment Follow-up caller.",
    languages: ["en", "hi"], persona: "Accounts assistant", instructions: "D-3: friendly reminder. D+1: reminder with ledger. D+7: queue a call with Payment Follow-up. Stop if a receipt is posted.",
    tools: ["lookup_invoice", "send_whatsapp", "record_ptp"],
    guardrails: {},
    escalateTo: "Meera Iyer (Accounts)",
    stats: { today: 12, week: 64, successRate: 97, hoursSaved: 7 }, lastActiveAt: "2026-10-02T10:00:00", owner: "Meera Iyer",
  },
  {
    id: "ag_dispatch", name: "Dispatch Planner", kind: "automation", status: "paused",
    description: "Prepares delivery challans and e-way bill drafts for orders whose finished goods are ready.",
    languages: ["en"], persona: "Logistics coordinator", instructions: "When FG stock covers a sales order line due in 3 days, draft the delivery challan and e-way bill. Ask stores to confirm vehicle.",
    tools: ["lookup_order", "lookup_stock", "update_order"],
    guardrails: { approvalAbove: 0 },
    escalateTo: "Arjun Mehta (Plant)",
    stats: { today: 0, week: 11, successRate: 88, hoursSaved: 4 }, lastActiveAt: "2026-09-30T16:00:00", owner: "Arjun Mehta",
  },
  {
    id: "ag_production", name: "Production Watch", kind: "automation", status: "live",
    description: "Flags work orders at risk of missing the promised date and suggests re-sequencing.",
    languages: ["en"], persona: "Production planner", instructions: "Every 2 hours compare job-card progress with plan. If a WO linked to a customer order will slip, alert the production head and queue an Order Status call.",
    tools: ["lookup_order", "update_order"],
    guardrails: {},
    escalateTo: "Prakash Deshmukh (Production)",
    stats: { today: 5, week: 29, successRate: 83, hoursSaved: 5 }, lastActiveAt: "2026-10-02T14:00:00", owner: "Prakash Deshmukh",
  },
  {
    id: "ag_grn", name: "Bill Matcher", kind: "automation", status: "live",
    description: "Matches purchase bills against PO and GRN, and flags rate or quantity mismatches before posting.",
    languages: ["en"], persona: "Accounts payable checker", instructions: "Match each bill line to PO rate and GRN accepted quantity. Tolerance ±0.5% rate, 0 qty. Mismatches go for approval with an explanation.",
    tools: ["match_bill"],
    guardrails: { approvalAbove: 0 },
    escalateTo: "Meera Iyer (Accounts)",
    stats: { today: 7, week: 33, successRate: 94, hoursSaved: 6 }, lastActiveAt: "2026-10-02T12:05:00", owner: "Meera Iyer",
  },
];

const seedCalls: AiCall[] = [
  {
    id: "call1", agentId: "ag_enquiry", direction: "inbound", name: "Rohit Saxena", company: "Unnati Hydraulics", phone: "+91 98903 22174",
    startedAt: "2026-10-02T13:52:00", durationSec: 248, status: "completed", outcome: "lead", sentiment: "positive", language: "hinglish",
    summary: "New customer needs 2,000 EN8 hydraulic cylinder end caps (Ø80, drawing on WhatsApp) by 25 Oct in Ahmedabad. Wants a quote today. Enquiry ENQ-2026-0148 created.",
    transcript: [
      { from: "agent", at: 0, text: "Namaste, Shakti Precision Components. Main Priya bol rahi hoon — aapki kya madad kar sakti hoon?" },
      { from: "customer", at: 5, text: "Hi, main Rohit, Unnati Hydraulics se. Humein cylinder end caps chahiye, EN8 material." },
      { from: "agent", at: 12, text: "Zaroor Rohit ji. Kitni quantity chahiye aur kis size mein?" },
      { from: "customer", at: 17, text: "Two thousand pieces. Outer diameter 80 mm. Drawing main WhatsApp kar dunga." },
      { from: "agent", at: 25, text: "Theek hai — 2,000 pieces, EN8, outer diameter 80 mm. Aapko kab tak chahiye aur delivery kahan hogi?" },
      { from: "customer", at: 33, text: "25 October tak, Ahmedabad. Price kya lagega?" },
      { from: "agent", at: 39, text: "Price hamare sales engineer drawing dekh kar bhejenge — aaj shaam tak quotation mil jayega. EN8 bar humare paas stock mein hai, toh 25 October possible lag raha hai." },
      { from: "customer", at: 52, text: "Good. Quotation email pe bhej dijiye — rohit@unnatihydraulics.in." },
      { from: "agent", at: 58, text: "Noted: rohit@unnatihydraulics.in. Main isi number pe WhatsApp bhej rahi hoon drawing ke liye. Aur kuch?" },
      { from: "customer", at: 66, text: "Nahi bas. Thank you." },
      { from: "agent", at: 68, text: "Dhanyavaad Rohit ji. Enquiry number ENQ-2026-0148 hai. Have a good day!" },
    ],
    extracted: [
      { label: "Company", value: "Unnati Hydraulics (new)" }, { label: "Part", value: "Cylinder end cap Ø80" }, { label: "Material", value: "EN8" },
      { label: "Quantity", value: "2,000 nos" }, { label: "Required by", value: "25 Oct 2026" }, { label: "Ship to", value: "Ahmedabad, Gujarat" },
      { label: "Email", value: "rohit@unnatihydraulics.in" },
    ],
    actions: [
      { label: "Created enquiry ENQ-2026-0148", href: "/ai/enquiries", status: "done" },
      { label: "Sent WhatsApp: drawing request", status: "done" },
      { label: "Draft quotation queued for approval", href: "/ai/tasks", status: "pending_approval" },
    ],
    costInr: 21,
  },
  {
    id: "call2", agentId: "ag_payment", direction: "outbound", partyId: "p2", name: "Vikram Shinde", company: "Sahyadri Tractors Pvt Ltd", phone: "+91 98220 55871",
    startedAt: "2026-10-02T14:02:00", durationSec: 0, status: "live", outcome: "info_given", sentiment: "neutral", language: "hi",
    summary: "Call in progress — reminding about INV/26-27/0396 due 24 Oct and older balance.",
    transcript: [
      { from: "agent", at: 0, text: "Namaskar, main Shakti Precision ke accounts se Arjun baat kar raha hoon. Kya main Vikram Shinde ji se baat kar sakta hoon?" },
      { from: "customer", at: 6, text: "Haan, boliye." },
      { from: "agent", at: 8, text: "Vikram ji, invoice 0371 ka ₹2,84,120 ka payment 28 September ko due tha. Kya aap bata sakte hain yeh kab tak clear hoga?" },
    ],
    extracted: [], actions: [], campaignId: "cmp1", costInr: 0,
  },
  {
    id: "call3", agentId: "ag_payment", direction: "outbound", partyId: "p1", name: "Anil Joshi", company: "Deccan Motors Ltd", phone: "+91 98220 11402",
    startedAt: "2026-10-02T12:31:00", durationSec: 156, status: "completed", outcome: "promise_to_pay", sentiment: "positive", language: "en",
    summary: "Anil confirmed INV/26-27/0362 (₹1,92,400) is approved; RTGS on 6 Oct. Ledger sent on WhatsApp.",
    transcript: [
      { from: "agent", at: 0, text: "Good afternoon, this is Arjun from Shakti Precision accounts. Am I speaking with Mr Anil Joshi?" },
      { from: "customer", at: 5, text: "Yes, speaking." },
      { from: "agent", at: 7, text: "Thank you. Invoice INV/26-27/0362 for ₹1,92,400 was due on 25 September. Could you tell me when we can expect payment?" },
      { from: "customer", at: 17, text: "It's approved already. Our payment run is Tuesday, so 6th October by RTGS." },
      { from: "agent", at: 24, text: "Thank you — I've noted payment on 6 October by RTGS. Shall I send the updated ledger on WhatsApp?" },
      { from: "customer", at: 31, text: "Yes please." },
      { from: "agent", at: 33, text: "Sent. Have a good day, Mr Joshi." },
    ],
    extracted: [{ label: "Invoice", value: "INV/26-27/0362" }, { label: "Amount", value: "₹1,92,400" }, { label: "Promised date", value: "6 Oct 2026" }, { label: "Mode", value: "RTGS" }],
    actions: [{ label: "Recorded promise-to-pay · 6 Oct", href: "/finance/ageing", status: "done" }, { label: "Sent ledger on WhatsApp", status: "done" }],
    campaignId: "cmp1", costInr: 14,
  },
  {
    id: "call4", agentId: "ag_payment", direction: "outbound", partyId: "p4", name: "Hitesh Patel", company: "Narmada Pumps & Valves", phone: "+91 98250 33190",
    startedAt: "2026-10-02T11:48:00", durationSec: 211, status: "transferred", outcome: "escalated", sentiment: "negative", language: "hinglish",
    summary: "Customer disputes ₹38,600 short-payment: claims 120 pcs rejected in Sept lot. Transferred to Meera Iyer; complaint noted.",
    transcript: [
      { from: "agent", at: 0, text: "Namaskar Hitesh ji, Shakti Precision accounts se Arjun. Invoice 0358 mein ₹38,600 balance pending hai." },
      { from: "customer", at: 9, text: "Woh balance nahi banta. September lot mein 120 pieces reject hue the, debit note bheja tha humne." },
      { from: "agent", at: 18, text: "Samajh gaya. Main aapko abhi hamare accountant Meera Iyer ji se connect karta hoon taaki debit note verify ho sake." },
      { from: "staff", at: 30, text: "Hello Hitesh ji, Meera here — I have the debit note number, checking with quality now." },
    ],
    extracted: [{ label: "Disputed amount", value: "₹38,600" }, { label: "Reason", value: "120 pcs rejected (Sept lot)" }, { label: "Customer ref", value: "Debit note NPV/DN/0912" }],
    actions: [{ label: "Transferred to Meera Iyer", status: "done" }, { label: "Logged dispute on INV/26-27/0358", href: "/finance/ageing", status: "done" }],
    campaignId: "cmp1", costInr: 19,
  },
  {
    id: "call5", agentId: "ag_order", direction: "outbound", partyId: "p5", name: "Sanjay Malik", company: "Varun Auto Components Ltd", phone: "+91 98110 77412",
    startedAt: "2026-10-02T12:40:00", durationSec: 74, status: "completed", outcome: "info_given", sentiment: "positive", language: "en",
    summary: "Informed dispatch of INV/26-27/0412 on HR55 AK 2201, e-way bill shared on WhatsApp. ETA 4 Oct.",
    transcript: [
      { from: "agent", at: 0, text: "Hello Mr Malik, this is Priya from Shakti Precision. Your order SO-2026-00228 was dispatched today on vehicle HR55 AK 2201." },
      { from: "customer", at: 9, text: "Great, when will it reach?" },
      { from: "agent", at: 12, text: "Expected on 4 October. I've sent the invoice and e-way bill to this number on WhatsApp." },
      { from: "customer", at: 19, text: "Received, thanks." },
    ],
    extracted: [{ label: "Order", value: "SO-2026-00228" }, { label: "Vehicle", value: "HR55 AK 2201" }, { label: "ETA", value: "4 Oct 2026" }],
    actions: [{ label: "Sent invoice + e-way bill on WhatsApp", status: "done" }],
    costInr: 7,
  },
  {
    id: "call6", agentId: "ag_order", direction: "outbound", partyId: "p2", name: "Vikram Shinde", company: "Sahyadri Tractors Pvt Ltd", phone: "+91 98220 55871",
    startedAt: "2026-10-02T10:05:00", durationSec: 132, status: "completed", outcome: "date_confirmed", sentiment: "neutral", language: "hi",
    summary: "SO-2026-00233 delayed 3 days (CNC-02 spindle repair). Customer accepted revised date 15 Oct; asked for part shipment of 500 pcs on 12 Oct.",
    transcript: [
      { from: "agent", at: 0, text: "Namaskar Vikram ji, Shakti Precision se Priya. Order 233 ke baare mein update dena tha." },
      { from: "agent", at: 6, text: "Ek CNC machine ki spindle repair ki wajah se delivery 12 ki jagah 15 October ho jayegi." },
      { from: "customer", at: 15, text: "Hmm. 500 pieces 12 ko bhej sakte ho? Baaki 15 ko chalega." },
      { from: "agent", at: 22, text: "Main note kar rahi hoon: 500 pieces 12 October, baaki 15 October. Plant team confirm karke WhatsApp karegi." },
    ],
    extracted: [{ label: "Order", value: "SO-2026-00233" }, { label: "Revised date", value: "15 Oct 2026" }, { label: "Request", value: "Part shipment 500 pcs on 12 Oct" }],
    actions: [{ label: "Updated SO-2026-00233 delivery date", href: "/sales/orders", status: "done" }, { label: "Part-shipment request sent to plant", href: "/ai/tasks", status: "pending_approval" }],
    costInr: 12,
  },
  {
    id: "call7", agentId: "ag_enquiry", direction: "inbound", name: "Unknown caller", phone: "+91 80 4122 9087",
    startedAt: "2026-10-02T09:12:00", durationSec: 41, status: "completed", outcome: "info_given", sentiment: "neutral", language: "en",
    summary: "Job-seeker asking about CNC operator openings. Shared HR email; no enquiry created.",
    transcript: [
      { from: "agent", at: 0, text: "Hello, Shakti Precision Components, this is Priya. How can I help?" },
      { from: "customer", at: 4, text: "Do you have openings for CNC operators?" },
      { from: "agent", at: 8, text: "Please email your CV to hr@shaktiprecision.in and the HR team will get back to you." },
    ],
    extracted: [], actions: [], costInr: 4,
  },
  {
    id: "call8", agentId: "ag_vendor", direction: "outbound", partyId: "p6", name: "Kishor Bansal", company: "Mahalaxmi Steel Traders", phone: "+91 98230 44120",
    startedAt: "2026-10-02T11:15:00", durationSec: 96, status: "completed", outcome: "date_confirmed", sentiment: "positive", language: "mr",
    summary: "PO-2026-00187 (EN8 Ø32, 4 t) dispatching 3 Oct morning, vehicle MH12 RT 8812. Expected date updated.",
    transcript: [
      { from: "agent", at: 0, text: "Namaskar Kishorji, Shakti Precision kadun bolto. PO 187 cha EN8 bar kadhi pathavnar?" },
      { from: "customer", at: 7, text: "Udya sakali gaadi nighel, MH12 RT 8812. Char ton." },
      { from: "agent", at: 14, text: "Dhanyavaad. 3 October, char ton, MH12 RT 8812 — note kela." },
    ],
    extracted: [{ label: "PO", value: "PO-2026-00187" }, { label: "Dispatch", value: "3 Oct 2026" }, { label: "Vehicle", value: "MH12 RT 8812" }],
    actions: [{ label: "Updated PO expected date", href: "/purchase/orders", status: "done" }],
    costInr: 8,
  },
  {
    id: "call9", agentId: "ag_enquiry", direction: "inbound", name: "Missed call", phone: "+91 97640 11288",
    startedAt: "2026-10-02T08:02:00", durationSec: 0, status: "missed", outcome: "callback", sentiment: "neutral", language: "en",
    summary: "Caller hung up during greeting. Callback scheduled 10:00 and WhatsApp sent.",
    transcript: [], extracted: [], actions: [{ label: "Callback scheduled 10:00", status: "done" }], costInr: 1,
  },
  {
    id: "call10", agentId: "ag_payment", direction: "outbound", partyId: "p3", name: "Ravi Gowda", company: "Kaveri Engineering Works", phone: "+91 98450 22310",
    startedAt: "2026-10-02T11:02:00", durationSec: 30, status: "voicemail", outcome: "no_answer", sentiment: "neutral", language: "en",
    summary: "No answer; voicemail left and WhatsApp reminder sent. Retry at 16:00.",
    transcript: [{ from: "agent", at: 0, text: "Hello Mr Gowda, this is Arjun from Shakti Precision regarding invoice 0379. Please call us back on 020 6712 4410." }],
    extracted: [], actions: [{ label: "Sent WhatsApp reminder", status: "done" }], campaignId: "cmp1", costInr: 3,
  },
  {
    id: "call11", agentId: "ag_enquiry", direction: "inbound", name: "Deepa Nair", company: "Malabar Agro Machines", phone: "+91 94470 61123",
    startedAt: "2026-10-01T16:20:00", durationSec: 305, status: "completed", outcome: "lead", sentiment: "positive", language: "en",
    summary: "Repeat-type enquiry for 800 gearbox shafts (EN19, heat treated) per month from November. Wants sample of 20 pcs.",
    transcript: [
      { from: "agent", at: 0, text: "Hello, Shakti Precision Components, this is Priya. How can I help?" },
      { from: "customer", at: 4, text: "We're looking for a monthly supplier of gearbox shafts, EN19 hardened, around 800 a month." },
      { from: "agent", at: 12, text: "We can help. Could you share the drawing and the start month?" },
      { from: "customer", at: 18, text: "November. And we'd need 20 samples first." },
    ],
    extracted: [{ label: "Part", value: "Gearbox shaft (EN19, HT)" }, { label: "Volume", value: "800 / month" }, { label: "Start", value: "Nov 2026" }, { label: "Samples", value: "20 pcs" }],
    actions: [{ label: "Created enquiry ENQ-2026-0146", href: "/ai/enquiries", status: "done" }],
    costInr: 26,
  },
  {
    id: "call12", agentId: "ag_payment", direction: "outbound", partyId: "p5", name: "Sanjay Malik", company: "Varun Auto Components Ltd", phone: "+91 98110 77412",
    startedAt: "2026-10-01T15:10:00", durationSec: 0, status: "failed", outcome: "no_answer", sentiment: "neutral", language: "en",
    summary: "Number on DND for promotional calls; transactional call blocked by carrier. Switched to WhatsApp.",
    transcript: [], extracted: [], actions: [{ label: "Sent WhatsApp reminder", status: "done" }], campaignId: "cmp1", costInr: 0,
  },
];

const seedEnquiries: AiEnquiry[] = [
  { id: "enq148", number: "ENQ-2026-0148", source: "call", callId: "call1", company: "Unnati Hydraulics", contact: "Rohit Saxena", phone: "+91 98903 22174", email: "rohit@unnatihydraulics.in", city: "Ahmedabad", product: "Cylinder end cap Ø80", spec: "EN8, drawing via WhatsApp", qty: 2000, uom: "nos", requiredBy: "2026-10-25", status: "new", score: 82, aiNote: "New customer, clear spec and date, raw material in stock. Good fit for CNC-01/02.", estValue: 640000, assignedTo: "Neha Kulkarni", createdAt: "2026-10-02T13:56:00" },
  { id: "enq147", number: "ENQ-2026-0147", source: "whatsapp", company: "Deccan Motors Ltd", contact: "Anil Joshi", phone: "+91 98220 11402", city: "Pune", product: "Flange 6-hole (repeat)", spec: "As per DML-FL-220 rev C", qty: 1500, uom: "nos", targetPrice: 210, requiredBy: "2026-10-30", status: "qualified", score: 91, aiNote: "Repeat part; last price ₹218. Customer target ₹210 is within 5% discount guardrail.", estValue: 315000, assignedTo: "Neha Kulkarni", createdAt: "2026-10-02T10:40:00" },
  { id: "enq146", number: "ENQ-2026-0146", source: "call", callId: "call11", company: "Malabar Agro Machines", contact: "Deepa Nair", phone: "+91 94470 61123", city: "Kochi", product: "Gearbox shaft", spec: "EN19, hardened & ground", qty: 800, uom: "nos / month", requiredBy: "2026-11-15", status: "qualified", score: 76, aiNote: "Recurring volume (~₹14 L/yr). Needs heat treatment via Annapurna — add 6 days lead time.", estValue: 1400000, assignedTo: "Neha Kulkarni", createdAt: "2026-10-01T16:26:00" },
  { id: "enq145", number: "ENQ-2026-0145", source: "email", company: "Kaveri Engineering Works", contact: "Ravi Gowda", phone: "+91 98450 22310", city: "Bengaluru", product: "Bush SS304 Ø25", spec: "SS304, ID 16 H7", qty: 3000, uom: "nos", requiredBy: "2026-10-20", status: "quoted", score: 68, aiNote: "Quoted ₹46/pc. Customer usually decides in 5–7 days.", quotationNumber: "QT-2026-00112", estValue: 138000, assignedTo: "Neha Kulkarni", createdAt: "2026-09-29T11:05:00" },
  { id: "enq144", number: "ENQ-2026-0144", source: "web", company: "Prime Fluid Systems", contact: "Manoj Rao", phone: "+91 99000 31244", city: "Hosur", product: "Valve body", spec: "CI FG260 casting machining", qty: 400, uom: "nos", requiredBy: "2026-11-05", status: "new", score: 44, aiNote: "Casting supplied by customer? Not clear. Ask before quoting.", estValue: 180000, assignedTo: "Neha Kulkarni", createdAt: "2026-09-30T18:12:00" },
  { id: "enq143", number: "ENQ-2026-0143", source: "call", company: "Sahyadri Tractors Pvt Ltd", contact: "Vikram Shinde", phone: "+91 98220 55871", city: "Kolhapur", product: "Axle pin Ø32", spec: "EN8, induction hardened", qty: 5000, uom: "nos", requiredBy: "2026-11-20", status: "won", score: 95, aiNote: "Converted to SO-2026-00235.", quotationNumber: "QT-2026-00109", estValue: 410000, assignedTo: "Neha Kulkarni", createdAt: "2026-09-24T12:30:00" },
  { id: "enq142", number: "ENQ-2026-0142", source: "call", company: "Shivam Pumps", contact: "Ajay Kale", phone: "+91 93700 12441", city: "Nashik", product: "Impeller shaft", spec: "SS410", qty: 200, uom: "nos", requiredBy: "2026-10-05", status: "lost", score: 31, aiNote: "Required date too short for SS410 procurement.", estValue: 90000, assignedTo: "Neha Kulkarni", createdAt: "2026-09-22T09:44:00", lostReason: "Lead time" },
];

const t = (id: string, name: string, company: string, phone: string, ref: string, status: TargetStatus, attempts: number, result?: string, amount?: number, callId?: string): CampaignTarget =>
  ({ id, name, company, phone, ref, status, attempts, result, amount, callId });

const seedCampaigns: AiCampaign[] = [
  {
    id: "cmp1", name: "Overdue > 7 days · October week 1", agentId: "ag_payment", purpose: "payment", status: "running",
    audience: "Customers with invoices overdue more than 7 days", startAt: "2026-10-02T10:30:00", window: { from: "10:30", to: "18:00" }, maxAttempts: 3,
    createdBy: "Meera Iyer", createdAt: "2026-10-01T18:00:00",
    targets: [
      t("ct1", "Anil Joshi", "Deccan Motors Ltd", "+91 98220 11402", "INV/26-27/0362", "done", 1, "Promise to pay · 6 Oct", 192400, "call3"),
      t("ct2", "Hitesh Patel", "Narmada Pumps & Valves", "+91 98250 33190", "INV/26-27/0358", "done", 1, "Disputed · escalated", 38600, "call4"),
      t("ct3", "Ravi Gowda", "Kaveri Engineering Works", "+91 98450 22310", "INV/26-27/0379", "no_answer", 1, "Voicemail · retry 16:00", 76300, "call10"),
      t("ct4", "Vikram Shinde", "Sahyadri Tractors Pvt Ltd", "+91 98220 55871", "INV/26-27/0371", "calling", 1, undefined, 284120, "call2"),
      t("ct5", "Sanjay Malik", "Varun Auto Components Ltd", "+91 98110 77412", "INV/26-27/0366", "dnd", 1, "Carrier blocked · WhatsApp sent", 54900, "call12"),
      t("ct6", "Om Prakash", "Om Sai Press Tools", "+91 97650 12890", "INV/26-27/0349", "queued", 0, undefined, 118000),
      t("ct7", "Rakesh Jain", "Jain Industrial Supplies", "+91 98200 44781", "INV/26-27/0352", "queued", 0, undefined, 46200),
    ],
  },
  {
    id: "cmp2", name: "Dispatch confirmations · daily", agentId: "ag_order", purpose: "order_update", status: "running",
    audience: "Customers whose order was invoiced today", startAt: "2026-10-02T12:00:00", window: { from: "12:00", to: "19:00" }, maxAttempts: 2,
    createdBy: "Arjun Mehta", createdAt: "2026-09-15T09:00:00",
    targets: [
      t("ct8", "Sanjay Malik", "Varun Auto Components Ltd", "+91 98110 77412", "SO-2026-00228", "done", 1, "Informed · ETA 4 Oct", undefined, "call5"),
      t("ct9", "Anil Joshi", "Deccan Motors Ltd", "+91 98220 11402", "SO-2026-00231", "queued", 0),
    ],
  },
  {
    id: "cmp3", name: "PO due in 2 days", agentId: "ag_vendor", purpose: "vendor", status: "completed",
    audience: "Vendors with PO lines due within 2 days and no GRN", startAt: "2026-10-02T11:00:00", window: { from: "11:00", to: "13:00" }, maxAttempts: 2,
    createdBy: "Santosh Kale", createdAt: "2026-10-02T07:05:00",
    targets: [
      t("ct10", "Kishor Bansal", "Mahalaxmi Steel Traders", "+91 98230 44120", "PO-2026-00187", "done", 1, "Dispatch 3 Oct", undefined, "call8"),
      t("ct11", "Farhan Merchant", "Bharat Bearings Co", "+91 98200 71102", "PO-2026-00189", "done", 2, "Dispatch 4 Oct"),
      t("ct12", "Ganesh Pawar", "Shree Ganesh Plating Works", "+91 98500 66120", "JW/26-27/0088", "done", 1, "Return 5 Oct"),
    ],
  },
  {
    id: "cmp4", name: "Post-delivery feedback · pilot", agentId: "ag_feedback", purpose: "feedback", status: "draft",
    audience: "Customers with deliveries 3 days ago", startAt: "2026-10-05T11:00:00", window: { from: "11:00", to: "17:00" }, maxAttempts: 1,
    createdBy: "Prakash Deshmukh", createdAt: "2026-10-02T09:30:00", targets: [],
  },
];

const seedAutomations: AiAutomation[] = [
  { id: "au1", agentId: "ag_quote", name: "Draft quotation for qualified enquiries", trigger: { kind: "event", label: "Enquiry moved to Qualified" }, conditions: ["Drawing or part code present", "Quantity and required-by date known"], steps: ["Find price in customer price list, else default list", "Estimate cost from routing hours for new parts", "Draft quotation with validity 15 days", "Send for approval to Sales"], approval: "always", enabled: true, runsToday: 4, runsWeek: 21, successRate: 92, lastRunAt: "2026-10-02T13:20:00" },
  { id: "au2", agentId: "ag_reorder", name: "Raise requisitions below reorder level", trigger: { kind: "schedule", label: "Daily at 07:00 and 15:00" }, conditions: ["Free stock < reorder level", "No open PO covering the shortfall"], steps: ["Compute qty = max(reorder qty, 14-day WO shortfall)", "Pick preferred vendor and last rate", "Create purchase requisition"], approval: "above_threshold", threshold: 100000, enabled: true, runsToday: 1, runsWeek: 12, successRate: 100, lastRunAt: "2026-10-02T07:00:00", nextRunAt: "2026-10-02T15:00:00" },
  { id: "au3", agentId: "ag_invoice", name: "Invoice reminders D-3 / D+1 / D+7", trigger: { kind: "schedule", label: "Daily at 10:00" }, conditions: ["Invoice unpaid", "Customer not on hold"], steps: ["D-3: WhatsApp friendly reminder", "D+1: WhatsApp with ledger PDF", "D+7: add to Payment Follow-up call campaign"], approval: "none", enabled: true, runsToday: 1, runsWeek: 7, successRate: 97, lastRunAt: "2026-10-02T10:00:00", nextRunAt: "2026-10-03T10:00:00" },
  { id: "au4", agentId: "ag_dispatch", name: "Prepare challan & e-way bill drafts", trigger: { kind: "event", label: "FG stock covers an order line due in 3 days" }, conditions: ["Customer not on credit hold", "Transporter known"], steps: ["Draft delivery challan", "Draft e-way bill (Part A)", "Ask stores to confirm vehicle"], approval: "always", enabled: false, runsToday: 0, runsWeek: 11, successRate: 88, lastRunAt: "2026-09-30T16:00:00" },
  { id: "au5", agentId: "ag_production", name: "Flag work orders at risk", trigger: { kind: "schedule", label: "Every 2 hours, 08:00–20:00" }, conditions: ["WO linked to a sales order", "Projected finish > promised date"], steps: ["Alert production head with cause", "Suggest re-sequencing on alternate machine", "Queue Order Status call if slip > 2 days"], approval: "none", enabled: true, runsToday: 4, runsWeek: 29, successRate: 83, lastRunAt: "2026-10-02T14:00:00", nextRunAt: "2026-10-02T16:00:00" },
  { id: "au6", agentId: "ag_grn", name: "3-way match purchase bills", trigger: { kind: "event", label: "Purchase bill saved as draft" }, conditions: ["Bill linked to PO"], steps: ["Match rate to PO (±0.5%)", "Match qty to GRN accepted qty", "Post if matched, else send for approval with explanation"], approval: "above_threshold", threshold: 0, enabled: true, runsToday: 7, runsWeek: 33, successRate: 94, lastRunAt: "2026-10-02T12:05:00" },
  { id: "au7", agentId: "ag_order", name: "Call customers when an order slips", trigger: { kind: "event", label: "Production Watch flags slip > 2 days" }, conditions: ["Customer contact has a phone number", "Within calling hours"], steps: ["Call customer with reason and revised date", "Record their response on the order", "Escalate to plant manager if rejected"], approval: "none", enabled: true, runsToday: 1, runsWeek: 6, successRate: 90, lastRunAt: "2026-10-02T10:05:00" },
  { id: "au8", agentId: "ag_enquiry", name: "Missed call → callback", trigger: { kind: "event", label: "Missed or abandoned call on sales line" }, conditions: ["Not a known spam number"], steps: ["Send WhatsApp: 'Sorry we missed you'", "Schedule callback in next free slot"], approval: "none", enabled: true, runsToday: 2, runsWeek: 9, successRate: 100, lastRunAt: "2026-10-02T08:03:00" },
];

const seedTasks: AiTask[] = [
  { id: "tk1", agentId: "ag_quote", automationId: "au1", title: "Quotation for Deccan Motors · Flange 6-hole × 1,500", detail: "₹212/pc (last ₹218, customer target ₹210). Validity 15 days. Delivery 30 Oct.", kind: "quotation", status: "pending_approval", createdAt: "2026-10-02T13:20:00", docRef: "QT-2026-00114 (draft)", href: "/sales/quotations", amount: 318000, confidence: 88, reasoning: ["Repeat part DML-FL-220 rev C; last 3 orders at ₹218–₹222", "2.8% discount is within the 5% guardrail", "Capacity on CNC-02 free from 18 Oct"] },
  { id: "tk2", agentId: "ag_quote", automationId: "au1", title: "Quotation for Unnati Hydraulics · End cap Ø80 × 2,000", detail: "Estimated ₹318/pc from routing (turning 4.2 min, drilling 1.1 min). New customer: 50% advance.", kind: "quotation", status: "pending_approval", createdAt: "2026-10-02T13:58:00", docRef: "QT-2026-00115 (draft)", href: "/sales/quotations", amount: 636000, confidence: 71, reasoning: ["No price history — cost-plus from routing at ₹1,450/machine hour", "EN8 Ø85 bar in stock (3.1 t)", "Drawing not yet received; price may change"] },
  { id: "tk3", agentId: "ag_reorder", automationId: "au2", title: "Requisition: MS Round Bar EN8 Ø32 · 5,000 kg", detail: "Free stock 1,240 kg vs reorder level 2,000 kg; WO demand 3,600 kg in next 14 days.", kind: "purchase_requisition", status: "pending_approval", createdAt: "2026-10-02T07:00:00", docRef: "PR draft", href: "/purchase/requisitions", amount: 345000, confidence: 95, reasoning: ["Above ₹1,00,000 approval threshold", "Preferred vendor Mahalaxmi Steel Traders @ ₹69/kg", "Open PO-2026-00187 (4 t) already counted"] },
  { id: "tk4", agentId: "ag_reorder", automationId: "au2", title: "Requisition: Bearing 6204-2RS · 400 nos", detail: "Free stock 60 vs reorder level 150.", kind: "purchase_requisition", status: "done", createdAt: "2026-10-02T07:00:00", decidedBy: "Auto (below threshold)", decidedAt: "2026-10-02T07:00:00", docRef: "PR-2026-00098", href: "/purchase/requisitions", amount: 34000, confidence: 97, reasoning: ["Below approval threshold — created automatically"] },
  { id: "tk5", agentId: "ag_grn", automationId: "au6", title: "Bill mismatch: Bharat Bearings · BB/2026/1182", detail: "Rate ₹87.50 vs PO ₹85.00 on 300 nos (+2.9%). Difference ₹750 + GST.", kind: "bill_match", status: "pending_approval", createdAt: "2026-10-02T12:05:00", docRef: "PB draft · PO-2026-00189", href: "/purchase/bills", amount: 750, confidence: 99, reasoning: ["PO rate ₹85.00, bill rate ₹87.50", "GRN accepted 300/300 — quantity matches", "Vendor's last 2 bills were at PO rate"] },
  { id: "tk6", agentId: "ag_order", title: "Part shipment for SO-2026-00233 · 500 pcs on 12 Oct", detail: "Customer asked on call; needs plant confirmation and split delivery.", kind: "order_update", status: "pending_approval", createdAt: "2026-10-02T10:08:00", docRef: "SO-2026-00233", href: "/sales/orders", confidence: 80, reasoning: ["Job cards show 620 pcs through finishing by 11 Oct", "Split delivery adds one extra freight trip (~₹3,500)"] },
  { id: "tk7", agentId: "ag_production", automationId: "au5", title: "WO-2026-0412 at risk · CNC-02 down", detail: "Projected finish 15 Oct vs promised 12 Oct. Suggest moving op 20 to CNC-03 (second shift).", kind: "schedule", status: "approved", createdAt: "2026-10-02T08:00:00", decidedBy: "Prakash Deshmukh", decidedAt: "2026-10-02T08:20:00", docRef: "WO-2026-0412", href: "/manufacturing/work-orders", confidence: 77, reasoning: ["Spindle repair ETA 4 Oct", "CNC-03 second shift has 9 free hours this week"] },
  { id: "tk8", agentId: "ag_invoice", automationId: "au3", title: "12 WhatsApp reminders sent", detail: "5 × D-3, 4 × D+1 with ledger, 3 added to call campaign.", kind: "reminder", status: "done", createdAt: "2026-10-02T10:00:00", decidedBy: "Auto", decidedAt: "2026-10-02T10:00:00", confidence: 100, reasoning: ["Template 'payment_reminder_v2' approved by Meta"] },
  { id: "tk9", agentId: "ag_grn", automationId: "au6", title: "6 bills matched and posted", detail: "All within tolerance.", kind: "bill_match", status: "done", createdAt: "2026-10-02T11:40:00", decidedBy: "Auto", decidedAt: "2026-10-02T11:40:00", amount: 412800, confidence: 100, reasoning: ["Rate and quantity matched PO and GRN"] },
  { id: "tk10", agentId: "ag_dispatch", automationId: "au4", title: "e-way bill draft failed · SO-2026-00231", detail: "Transporter GSTIN missing on vehicle MH14 GU 4471.", kind: "dispatch", status: "failed", createdAt: "2026-09-30T16:00:00", docRef: "SO-2026-00231", href: "/finance/einvoice", confidence: 0, reasoning: ["Add transporter in Settings → Master data, then retry"] },
  { id: "tk11", agentId: "ag_quote", automationId: "au1", title: "Quotation for Kaveri Engineering · Bush SS304 × 3,000", detail: "₹46/pc. Approved and emailed.", kind: "quotation", status: "approved", createdAt: "2026-09-29T11:30:00", decidedBy: "Neha Kulkarni", decidedAt: "2026-09-29T12:10:00", docRef: "QT-2026-00112", href: "/sales/quotations", amount: 138000, confidence: 84, reasoning: ["Customer price list rate ₹46"] },
  { id: "tk12", agentId: "ag_enquiry", automationId: "au8", title: "Callback for +91 97640 11288", detail: "Missed call at 08:02. Callback at 10:00 reached Sunil (Om Engineering) — enquiry not yet confirmed.", kind: "callback", status: "running", createdAt: "2026-10-02T08:03:00", confidence: 60, reasoning: ["Caller unknown; WhatsApp delivered"] },
];

const seedSettings: AiSettings = {
  numbers: [
    { number: "+91 20 6712 4400", label: "Sales line", agentId: "ag_enquiry", direction: "inbound" },
    { number: "+91 20 6712 4410", label: "Accounts & customer care", agentId: "ag_payment", direction: "outbound" },
  ],
  callingWindow: { from: "10:00", to: "19:00" },
  callingDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  respectDnd: true,
  recordCalls: true,
  announceAi: true,
  maskPhoneNumbers: false,
  retentionDays: 90,
  maxConcurrentCalls: 4,
  monthlyMinutes: 3000,
  minutesUsed: 1184,
  monthlyBudget: 15000,
  spent: 5920,
  escalationPhone: "+91 98220 41870",
  escalationName: "Rajesh Agarwal",
  defaultLanguage: "hinglish",
  whatsappFallback: true,
  humanApprovalAbove: 100000,
};

/* ---------------- Store ---------------- */

interface AiState {
  mode: "demo" | "api";
  connections: { claude: boolean; phone: boolean; whatsapp: boolean };
  loadTenant: () => Promise<void>;
  resetToDemo: () => void;
  /** Ask an agent to ring someone: a customer or vendor, or the person on an earlier call. */
  placeCall: (r: { agentId: string; partyId?: string; callId?: string }) => Promise<void>;
  agents: AiAgent[];
  calls: AiCall[];
  enquiries: AiEnquiry[];
  campaigns: AiCampaign[];
  automations: AiAutomation[];
  tasks: AiTask[];
  settings: AiSettings;
  setAgentStatus: (id: string, status: AgentStatus) => void;
  updateAgent: (id: string, patch: Partial<AiAgent>) => void;
  addAgent: (a: Omit<AiAgent, "id" | "stats" | "lastActiveAt">) => string;
  updateEnquiry: (id: string, patch: Partial<AiEnquiry>) => void;
  addEnquiry: (e: Omit<AiEnquiry, "id" | "number" | "createdAt">) => string;
  setCampaignStatus: (id: string, status: CampaignStatus) => void;
  addCampaign: (c: Omit<AiCampaign, "id" | "createdAt">) => string;
  toggleAutomation: (id: string) => void;
  updateAutomation: (id: string, patch: Partial<AiAutomation>) => void;
  addAutomation: (a: Omit<AiAutomation, "id" | "runsToday" | "runsWeek" | "successRate" | "lastRunAt">) => string;
  decideTask: (id: string, approve: boolean, by: string, comment?: string) => Promise<void>;
  retryTask: (id: string) => void;
  updateSettings: (patch: Partial<AiSettings>) => void;
  /** Store a simulated test call from the agent builder. */
  addCall: (c: Omit<AiCall, "id">) => string;
}

const DEMO_NOW = "2026-10-02T14:10:00";
const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const demoState = () => ({
  mode: "demo" as const, connections: { claude: false, phone: false, whatsapp: false },
  agents: seedAgents, calls: seedCalls, enquiries: seedEnquiries, campaigns: seedCampaigns, automations: seedAutomations, tasks: seedTasks, settings: seedSettings,
});

/** Starting set for a company opening the module for the first time: everything off until someone turns it on. */
function starterAgents(): AiAgent[] {
  const own = (t?: string) => t?.replace(/Shakti Precision(?: Components)?/g, company.shortName || company.name);
  const working = new Set(["ag_reorder", "ag_invoice", "ag_order", "ag_grn", "ag_enquiry", "ag_payment", "ag_vendor", "ag_feedback"]);
  return seedAgents.filter((a) => working.has(a.id)).map((a) => ({
    ...a, status: "draft", persona: own(a.persona)!, greeting: own(a.greeting), instructions: own(a.instructions)!, description: own(a.description)!, escalateTo: "", owner: "", phoneNumber: undefined, lastActiveAt: "",
    stats: { today: 0, week: 0, successRate: 0, hoursSaved: 0 },
  }));
}
const starterAutomations = (): AiAutomation[] => {
  const base = { trigger: { kind: "schedule" as const, label: "Daily, from 07:00" }, enabled: false, runsToday: 0, runsWeek: 0, successRate: 0, lastRunAt: "" };
  return [
    { ...base, id: "au_reorder", engine: "reorder", agentId: "ag_reorder", name: "Raise requisitions for low stock", conditions: ["Free stock below reorder level", "Not already on order or requested"], steps: ["Work out the quantity", "Take the vendor and rate from the last purchase order", "Raise a requisition once approved"], approval: "always", threshold: 0 },
    { ...base, id: "au_bills", engine: "bill_match", agentId: "ag_grn", name: "3-way match purchase bills", conditions: ["Bill not posted yet"], steps: ["Compare the rate with the order", "Compare the quantity with the receipt", "Post a matching bill once approved"], approval: "always" },
    { ...base, id: "au_reminders", engine: "invoice_reminder", agentId: "ag_invoice", name: "Remind customers about overdue invoices", conditions: ["Invoice past its due date", "Once a week per customer"], steps: ["Add up what is overdue", "Send a WhatsApp reminder once approved"], approval: "always" },
    { ...base, id: "au_late", engine: "late_orders", agentId: "ag_order", name: "Flag late and nearly late orders", conditions: ["Promised within 2 days, or already late"], steps: ["Check what is still to be delivered", "Add it to Task approvals"], approval: "always" },
  ];
};

type Kind = "agent" | "enquiry" | "campaign" | "automation" | "settings";

export const useAi = create<AiState>()(
  persist(
    (set, get) => {
      const LIST = { agent: "agents", enquiry: "enquiries", campaign: "campaigns", automation: "automations" } as const;
      /** Save on the server; put back what it holds if it refuses. */
      const save = (kind: Kind, id: string) => {
        if (get().mode !== "api") return;
        const record = kind === "settings" ? get().settings : (get()[LIST[kind]] as { id: string }[]).find((x) => x.id === id);
        void tenantApi<Record<string, unknown>>("ai", `/${kind}/${encodeURIComponent(id)}`, "PUT", { record }).then(
          (saved) => { if (kind !== "settings") set((s) => ({ [LIST[kind]]: (s[LIST[kind]] as { id: string }[]).map((x) => (x.id === id ? saved : x)) }) as Partial<AiState>); },
          (e) => { toast.error(e instanceof Error ? e.message : "Could not save"); void get().loadTenant().catch(() => undefined); },
        );
      };
      return {
        ...demoState(),

        loadTenant: async () => {
          type Data = Pick<AiState, "connections" | "agents" | "calls" | "enquiries" | "campaigns" | "automations" | "tasks" | "settings">;
          const data = await tenantApi<Data>("ai", "");
          const fresh = data.agents.length === 0;
          const today = localDateTime().slice(0, 10);
          const week = localDateTime(new Date(Date.now() - 6 * 864e5)).slice(0, 10);
          const agents = (fresh ? starterAgents() : data.agents).map((a) => {
            const mine = data.calls.filter((c) => c.agentId === a.id && c.status !== "live").map((c) => ({ at: c.startedAt, good: ["completed", "transferred"].includes(c.status), sec: c.durationSec }));
            const jobs = data.tasks.filter((t) => t.agentId === a.id).map((t) => ({ at: t.createdAt, good: t.status !== "failed", sec: 0 }));
            const all = [...mine, ...jobs];
            return { ...a, stats: { today: all.filter((x) => x.at.startsWith(today)).length, week: all.filter((x) => x.at.slice(0, 10) >= week).length, successRate: all.length ? Math.round((all.filter((x) => x.good).length / all.length) * 100) : 0, hoursSaved: Math.round(mine.reduce((h, x) => h + x.sec, 0) / 360) / 10 } };
          });
          set({ mode: "api", ...data, agents, automations: fresh ? starterAutomations() : data.automations });
          if (fresh) {
            // Only the owner or plant manager may set the module up; others see the list without saving it.
            const put = (kind: string, id: string, record: unknown) => tenantApi("ai", `/${kind}/${id}`, "PUT", { record });
            await Promise.all([...agents.map((a) => put("agent", a.id, a)), ...starterAutomations().map((a) => put("automation", a.id, a))]).catch(() => undefined);
          }
        },
        resetToDemo: () => set(demoState()),
        placeCall: async (r) => {
          await tenantApi("ai", "/calls", "POST", r);
          await get().loadTenant();
        },

        setAgentStatus: (id, status) => { set((s) => ({ agents: s.agents.map((a) => (a.id === id ? { ...a, status } : a)) })); save("agent", id); },
        updateAgent: (id, patch) => { set((s) => ({ agents: s.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)) })); save("agent", id); },
        addAgent: (a) => {
          const id = uid("ag_");
          set((s) => ({ agents: [...s.agents, { ...a, id, stats: { today: 0, week: 0, successRate: 0, hoursSaved: 0 }, lastActiveAt: "" }] }));
          save("agent", id);
          return id;
        },

        updateEnquiry: (id, patch) => { set((s) => ({ enquiries: s.enquiries.map((e) => (e.id === id ? { ...e, ...patch } : e)) })); save("enquiry", id); },
        addEnquiry: (e) => {
          const id = uid("enq");
          const n = 148 + get().enquiries.filter((x) => !x.id.startsWith("enq1")).length + 1;
          set((s) => ({ enquiries: [{ ...e, id, number: `ENQ-${aiNow().slice(0, 4)}-${String(n).padStart(4, "0")}`, createdAt: aiNow() }, ...s.enquiries] }));
          save("enquiry", id);
          return id;
        },

        setCampaignStatus: (id, status) => { set((s) => ({ campaigns: s.campaigns.map((c) => (c.id === id ? { ...c, status } : c)) })); save("campaign", id); },
        addCampaign: (c) => {
          const id = uid("cmp");
          set((s) => ({ campaigns: [{ ...c, id, createdAt: aiNow() }, ...s.campaigns] }));
          save("campaign", id);
          return id;
        },

        toggleAutomation: (id) => { set((s) => ({ automations: s.automations.map((a) => (a.id === id ? { ...a, enabled: !a.enabled } : a)) })); save("automation", id); },
        updateAutomation: (id, patch) => { set((s) => ({ automations: s.automations.map((a) => (a.id === id ? { ...a, ...patch } : a)) })); save("automation", id); },
        addAutomation: (a) => {
          const id = uid("au");
          set((s) => ({ automations: [...s.automations, { ...a, id, runsToday: 0, runsWeek: 0, successRate: 0, lastRunAt: "" }] }));
          save("automation", id);
          return id;
        },

        decideTask: async (id, approve, by, comment) => {
          const done = get().mode === "api" ? await tenantApi<AiTask>("ai", `/tasks/${encodeURIComponent(id)}/decide`, "POST", { approve, comment }) : null;
          set((s) => ({ tasks: s.tasks.map((x) => (x.id === id ? done ?? { ...x, status: approve ? "approved" : "rejected", decidedBy: by, decidedAt: DEMO_NOW } : x)) }));
        },
        retryTask: (id) => { if (get().mode === "demo") set((s) => ({ tasks: s.tasks.map((x) => (x.id === id ? { ...x, status: "running" } : x)) })); },

        updateSettings: (patch) => { set((s) => ({ settings: { ...s.settings, ...patch } })); save("settings", "settings"); },

        addCall: (c) => {
          const id = uid("call");
          set((s) => ({ calls: [{ ...c, id }, ...s.calls] }));
          return id;
        },
      };
    },
    {
      name: "factory-erp-ai", version: 1,
      // Only the demo is kept in the browser. A company's records stay on the server.
      partialize: (s) => (s.mode === "demo" ? { agents: s.agents, calls: s.calls, enquiries: s.enquiries, campaigns: s.campaigns, automations: s.automations, tasks: s.tasks, settings: s.settings } : {}),
    },
  ),
);

/* ---------------- Helpers ---------------- */

/** The current time: real for a signed-in company, fixed for the sample data. */
export const aiNow = () => (useAi.getState().mode === "api" ? localDateTime() : DEMO_NOW);

export function fmtDuration(sec: number) {
  if (!sec) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export const isVoice = (a: Pick<AiAgent, "kind">) => a.kind !== "automation";
