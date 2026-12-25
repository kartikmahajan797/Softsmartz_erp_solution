"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  Bot, CheckCircle2, Circle, Loader2, Mic, MicOff, Pause, Phone, PhoneIncoming, PhoneOff, PhoneOutgoing, Play, Rocket, Save, Send, Workflow,
} from "lucide-react";
import { toast } from "sonner";
import { Card, EmptyState, FieldGrid, FormPage, Notebook } from "@/components/erp/form-view";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import {
  AGENT_TOOLS, aiNow, type AiAgent, type AiCall, type CallOutcome, fmtDuration, KIND_LABEL, type Lang, LANG_LABEL, OUTCOME_LABEL,
  type TranscriptLine, useAi,
} from "@/lib/store/ai";
import { cn, formatDateTime, formatINR0 } from "@/lib/utils";
import { LiveAgentTest, LiveRun } from "@/components/ai/live";

const STATUS: Record<AiAgent["status"], { tone: Tone; label: string }> = {
  live: { tone: "success", label: "Live" },
  paused: { tone: "warning", label: "Paused" },
  draft: { tone: "neutral", label: "Draft" },
};

const VOICES = ["Priya · warm, Indian English", "Arjun · calm, Hindi / English", "Kavya · bright, Hinglish", "Rahul · formal, English", "Sneha · soft, Marathi / Hindi"];

export default function AgentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const agent = useAi((s) => s.agents.find((a) => a.id === id));

  if (!agent) {
    return (
      <FormPage crumbs={[{ label: "AI Agents", href: "/ai" }, { label: "Agents", href: "/ai/agents" }, { label: "Not found" }]}>
        <EmptyState icon={<Bot />} title="Agent not found" body="It may have been deleted, or the link is wrong." action={<Link href="/ai/agents" className="text-sm font-medium text-primary-700 hover:underline">Back to agents</Link>} />
      </FormPage>
    );
  }
  return <AgentView key={agent.id} agent={agent} />;
}

function AgentView({ agent }: { agent: AiAgent }) {
  const setStatus = useAi((s) => s.setAgentStatus);
  const calls = useAi((s) => s.calls);
  const tasks = useAi((s) => s.tasks);
  const automations = useAi((s) => s.automations);
  const voice = agent.kind !== "automation";
  const isLive = useAi((s) => s.mode === "api");
  const myCalls = calls.filter((c) => c.agentId === agent.id);
  const myTasks = tasks.filter((t) => t.agentId === agent.id);

  const goLive = () => {
    if (!agent.instructions.trim()) return toast.error("Add instructions before going live");
    if (voice && !agent.greeting?.trim()) return toast.error("Add a greeting before going live");
    setStatus(agent.id, "live");
    toast.success(`${agent.name} is live`);
  };

  return (
    <FormPage
      crumbs={[{ label: "AI Agents", href: "/ai" }, { label: "Agents", href: "/ai/agents" }, { label: agent.name }]}
      actions={
        <>
          {agent.status !== "live" && <Button variant="primary" onClick={goLive}><Rocket /> Go live</Button>}
          {agent.status === "live" && <Button onClick={() => { setStatus(agent.id, "paused"); toast(`${agent.name} paused`); }}><Pause /> Pause</Button>}
          {agent.status === "paused" && <Button variant="ghost" onClick={() => { setStatus(agent.id, "draft"); toast(`${agent.name} moved to draft`); }}>Move to draft</Button>}
        </>
      }
      status={<Badge tone={STATUS[agent.status].tone}>{STATUS[agent.status].label}</Badge>}
    >
      <section className="rounded-xl border border-line bg-surface p-5 shadow-xs">
        <div className="flex flex-wrap items-start gap-4">
          <span className={cn("flex size-12 items-center justify-center rounded-xl text-white [&_svg]:size-6", voice ? "bg-[#4f46e5]" : "bg-[#0f766e]")}>
            {agent.kind === "voice_inbound" ? <PhoneIncoming /> : agent.kind === "voice_outbound" ? <PhoneOutgoing /> : <Workflow />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium tracking-wide text-ink-3 uppercase">{KIND_LABEL[agent.kind]}</div>
            <h1 className="text-xl font-semibold">{agent.name}</h1>
            <p className="mt-1 max-w-3xl text-sm text-ink-2">{agent.description}</p>
          </div>
          <div className="grid grid-cols-4 gap-4 text-center">
            {[
              [agent.stats.today, voice ? "Calls today" : "Tasks today"],
              [agent.stats.week, "This week"],
              [`${agent.stats.successRate}%`, "Success"],
              [`${agent.stats.hoursSaved} h`, "Saved / wk"],
            ].map(([v, l]) => (
              <div key={l}><div className="tabular text-lg font-semibold">{v}</div><div className="text-2xs text-ink-3">{l}</div></div>
            ))}
          </div>
        </div>

        <Notebook
          tabs={[
            { key: "setup", label: "Setup", content: <SetupTab agent={agent} /> },
            { key: "tools", label: "Tools & guardrails", count: agent.tools.length, content: <ToolsTab agent={agent} /> },
            { key: "test", label: voice ? "Test call" : isLive ? "Run" : "Dry run", content: voice ? (isLive ? <LiveAgentTest agent={agent} /> : <CallSimulator agent={agent} />) : isLive ? <LiveRun automations={automations.filter((a) => a.agentId === agent.id)} /> : <DryRun agent={agent} automations={automations.filter((a) => a.agentId === agent.id)} /> },
            { key: "activity", label: "Activity", count: myCalls.length + myTasks.length, content: <ActivityTab calls={myCalls} tasks={myTasks} /> },
            { key: "performance", label: "Performance", content: <PerformanceTab agent={agent} calls={myCalls} /> },
          ]}
        />
      </section>
    </FormPage>
  );
}

/* ---------------- Setup ---------------- */

function SetupTab({ agent }: { agent: AiAgent }) {
  const updateAgent = useAi((s) => s.updateAgent);
  const voice = agent.kind !== "automation";
  const [f, setF] = React.useState({
    name: agent.name, description: agent.description, persona: agent.persona, voice: agent.voice ?? VOICES[0], languages: agent.languages,
    greeting: agent.greeting ?? "", instructions: agent.instructions, escalateTo: agent.escalateTo, phoneNumber: agent.phoneNumber ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = () => {
    if (!f.name.trim()) return toast.error("Name is required");
    if (!f.languages.length) return toast.error("Pick at least one language");
    updateAgent(agent.id, {
      name: f.name.trim(), description: f.description.trim(), persona: f.persona.trim(), languages: f.languages, instructions: f.instructions,
      escalateTo: f.escalateTo.trim(),
      ...(voice ? { voice: f.voice, greeting: f.greeting, phoneNumber: f.phoneNumber.trim() || undefined } : {}),
    });
    toast.success("Agent saved");
  };

  return (
    <div className="space-y-4">
      <FieldGrid>
        <Field label="Name" required htmlFor="s-n"><Input id="s-n" value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label="Escalate to" htmlFor="s-e" hint="Person who takes over or approves"><Input id="s-e" value={f.escalateTo} onChange={(e) => set("escalateTo", e.target.value)} /></Field>
        {voice && (
          <Field label="Voice" htmlFor="s-v">
            <Select id="s-v" value={f.voice} onChange={(e) => set("voice", e.target.value)}>
              {[...new Set([f.voice, ...VOICES])].map((v) => <option key={v}>{v}</option>)}
            </Select>
          </Field>
        )}
        {voice && <Field label="Phone number" htmlFor="s-p" hint={agent.kind === "voice_inbound" ? "Calls to this number reach the agent" : "Caller ID shown to customers"}><Input id="s-p" value={f.phoneNumber} onChange={(e) => set("phoneNumber", e.target.value)} placeholder="+91 20 …" /></Field>}
        <Field label="Languages">
          <div className="flex flex-wrap gap-3 pt-1.5">
            {(Object.keys(LANG_LABEL) as Lang[]).map((l) => (
              <label key={l} className="flex items-center gap-1.5 text-sm">
                <Checkbox checked={f.languages.includes(l)} onChange={() => set("languages", f.languages.includes(l) ? f.languages.filter((x) => x !== l) : [...f.languages, l])} />
                {LANG_LABEL[l]}
              </label>
            ))}
          </div>
        </Field>
      </FieldGrid>
      <Field label="Description" layout="vertical" htmlFor="s-d"><Textarea id="s-d" rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
      <Field label="Persona" layout="vertical" htmlFor="s-pe" hint="Who the agent is and how it should sound"><Textarea id="s-pe" rows={2} value={f.persona} onChange={(e) => set("persona", e.target.value)} /></Field>
      {voice && (
        <Field label="Greeting" layout="vertical" htmlFor="s-g" hint="First sentence on every call. {contact} is replaced with the customer's name.">
          <Textarea id="s-g" rows={2} value={f.greeting} onChange={(e) => set("greeting", e.target.value)} />
        </Field>
      )}
      <Field label="Instructions" layout="vertical" htmlFor="s-i" hint="One rule per line. The agent follows these on every call or run.">
        <Textarea id="s-i" rows={8} value={f.instructions} onChange={(e) => set("instructions", e.target.value)} className="font-mono text-[13px]" />
      </Field>
      <div className="flex justify-end"><Button variant="primary" onClick={save}><Save /> Save setup</Button></div>
    </div>
  );
}

/* ---------------- Tools & guardrails ---------------- */

function ToolsTab({ agent }: { agent: AiAgent }) {
  const updateAgent = useAi((s) => s.updateAgent);
  const voice = agent.kind !== "automation";
  const [tools, setTools] = React.useState(agent.tools);
  const g = agent.guardrails;
  const [maxDiscount, setMaxDiscount] = React.useState(g.maxDiscountPct?.toString() ?? "");
  const [approvalAbove, setApprovalAbove] = React.useState(g.approvalAbove?.toString() ?? "");
  const [maxAttempts, setMaxAttempts] = React.useState(g.maxAttempts?.toString() ?? "");
  const [from, setFrom] = React.useState(g.callingHours?.from ?? "10:00");
  const [to, setTo] = React.useState(g.callingHours?.to ?? "19:00");
  const [neverSay, setNeverSay] = React.useState(g.neverSay ?? "");

  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
  const save = () => {
    const values = [num(maxDiscount), num(approvalAbove), num(maxAttempts)];
    if (values.some((v) => v !== undefined && (!Number.isFinite(v) || v < 0))) return toast.error("Guardrail values must be positive numbers");
    if (voice && from >= to) return toast.error("Calling hours: start must be before end");
    updateAgent(agent.id, {
      tools,
      guardrails: { maxDiscountPct: values[0], approvalAbove: values[1], maxAttempts: values[2], callingHours: voice ? { from, to } : undefined, neverSay: neverSay.trim() || undefined },
    });
    toast.success("Tools & guardrails saved");
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
      <Card title="Allowed ERP actions" action={<span className="text-xs text-ink-3">{tools.length} of {AGENT_TOOLS.length}</span>} bodyClassName="p-0">
        <ul className="divide-y divide-line">
          {AGENT_TOOLS.map((t) => (
            <li key={t.key}>
              <label className="flex cursor-pointer items-start gap-3 px-4 py-2.5 hover:bg-surface-2">
                <Checkbox className="mt-0.5" checked={tools.includes(t.key)} onChange={() => setTools((x) => (x.includes(t.key) ? x.filter((y) => y !== t.key) : [...x, t.key]))} />
                <span>
                  <span className="block text-sm font-medium">{t.label}</span>
                  <span className="block text-xs text-ink-3">{t.desc}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Guardrails">
        <div className="space-y-3">
          <Field label="Max discount (%)" layout="vertical" htmlFor="g-d" hint="Quotations above this need a person">
            <Input id="g-d" type="number" min={0} value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} placeholder="No discounts" />
          </Field>
          <Field label="Needs approval above (₹)" layout="vertical" htmlFor="g-a" hint="0 = every action needs approval; empty = never">
            <Input id="g-a" type="number" min={0} value={approvalAbove} onChange={(e) => setApprovalAbove(e.target.value)} />
          </Field>
          {voice && (
            <>
              <Field label="Max call attempts per contact" layout="vertical" htmlFor="g-m">
                <Input id="g-m" type="number" min={1} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} />
              </Field>
              <Field label="Calling hours" layout="vertical" hint="TRAI: no calls before 09:00 or after 21:00">
                <div className="flex items-center gap-2">
                  <Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
                  <span className="text-ink-3">to</span>
                  <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
                </div>
              </Field>
            </>
          )}
          <Field label="Never say / never do" layout="vertical" htmlFor="g-n">
            <Textarea id="g-n" rows={2} value={neverSay} onChange={(e) => setNeverSay(e.target.value)} placeholder="e.g. Prices, legal action" />
          </Field>
          <div className="flex justify-end"><Button variant="primary" onClick={save}><Save /> Save</Button></div>
        </div>
      </Card>
    </div>
  );
}

/* ---------------- Test call simulator ---------------- */

type Purpose = "enquiry" | "payment" | "order" | "vendor" | "feedback";

function purposeOf(a: AiAgent): Purpose {
  const n = `${a.id} ${a.name}`.toLowerCase();
  if (a.tools.includes("record_ptp") || n.includes("payment")) return "payment";
  if (n.includes("vendor")) return "vendor";
  if (n.includes("feedback")) return "feedback";
  if (a.tools.includes("create_lead") || n.includes("enquiry")) return "enquiry";
  return "order";
}

const QUICK: Record<Purpose, string[]> = {
  enquiry: ["Hi, I need 500 EN8 shafts", "Delivery by 20 October in Pune", "What will be the price?", "Do you have stock?", "Thank you, bye"],
  payment: ["Haan, boliye", "Payment next Tuesday", "We already paid last week", "Please send the ledger", "Not now, call later"],
  order: ["When will my order reach?", "Okay, that date works", "No, we need it earlier", "Send the e-way bill"],
  vendor: ["Material will dispatch tomorrow", "Vehicle number MH12 AB 1234", "There is a delay of 3 days", "Okay"],
  feedback: ["Everything was fine", "20 pieces were rejected", "Thread was damaged", "Thanks"],
};

interface SimState {
  facts: Record<string, string>;
  outcome: CallOutcome;
}

function agentReply(purpose: Purpose, text: string, state: SimState): string {
  const t = text.toLowerCase();
  const qty = text.match(/(\d[\d,]*)\s*(pcs|pieces|nos|units|shafts|kg)?/i);
  const date = text.match(/(\d{1,2})(st|nd|rd|th)?\s*(oct|october|nov|november|dec|december)/i);
  if (/\b(bye|thank|thanks|dhanyavaad|that'?s all)\b/.test(t)) return "Thank you for calling. I've noted everything — have a good day!";

  if (purpose === "enquiry") {
    if (qty && !state.facts.Quantity) state.facts.Quantity = qty[0];
    if (/en\d+|ss\d+|steel|brass|aluminium|alloy/i.test(text)) state.facts.Material = text.match(/en\d+|ss\d+|steel|brass|aluminium|alloy/i)![0].toUpperCase();
    if (date) state.facts["Required by"] = date[0];
    const city = text.match(/\bin ([A-Z][a-z]+)/);
    if (city) state.facts.City = city[1];
    if (/price|rate|cost|kitna|quote/.test(t)) return "Our sales engineer will send a detailed quotation within 4 working hours. Could you share the drawing on WhatsApp?";
    if (/stock|available|lead time/.test(t)) return "EN8 and EN19 bars are in stock, so standard parts usually ship in 10–12 days. I'll confirm in the quotation.";
    state.outcome = "lead";
    if (!state.facts.Quantity) return "Sure, I can help with that. What quantity do you need?";
    if (!state.facts["Required by"]) return `Got it — ${state.facts.Quantity}. By when do you need it, and where should we deliver?`;
    return `Thank you. I've created an enquiry: ${state.facts.Quantity}${state.facts.Material ? `, ${state.facts.Material}` : ""}, needed by ${state.facts["Required by"]}. Anything else?`;
  }

  if (purpose === "payment") {
    if (/already paid|paid last|kar diya/.test(t)) { state.outcome = "escalated"; state.facts.Claim = "Says already paid"; return "Thank you — could you share the UTR number? I'll ask our accountant to match it and call you back today."; }
    if (/ledger|statement|copy/.test(t)) return "Sending the updated ledger and invoice copies to this number on WhatsApp now.";
    if (/later|busy|not now/.test(t)) { state.outcome = "callback"; return "No problem. Shall I call you back tomorrow at 11 am?"; }
    if (/(mon|tues|wednes|thurs|fri|satur)day|tomorrow|next week|kal|\d{1,2}/.test(t)) { state.outcome = "promise_to_pay"; state.facts["Promised date"] = text; return "Thank you, I've recorded the payment commitment. You'll get a confirmation on WhatsApp."; }
    return "The invoice INV/26-27/0371 for ₹2,84,120 was due on 28 September. When can we expect the payment?";
  }

  if (purpose === "order") {
    if (/earlier|sooner|urgent|no,/.test(t)) { state.outcome = "escalated"; return "I understand. I'm connecting you to our plant manager to see what we can do."; }
    if (/e-?way|invoice|document/.test(t)) return "I've sent the invoice and e-way bill to this number on WhatsApp.";
    if (/ok|works|fine|theek/.test(t)) { state.outcome = "date_confirmed"; return "Thank you for confirming. I've updated the order."; }
    return "Your order SO-2026-00233 is scheduled for dispatch on 15 October due to a machine repair. Does that date work for you?";
  }

  if (purpose === "vendor") {
    const v = text.match(/[A-Z]{2}\s?\d{2}\s?[A-Z]{1,2}\s?\d{4}/i);
    if (v) state.facts.Vehicle = v[0].toUpperCase();
    if (/delay/.test(t)) { state.outcome = "escalated"; state.facts.Delay = text; return "Noted the delay. I'll inform our stores team — please share the new dispatch date."; }
    if (/tomorrow|dispatch|kal/.test(t)) { state.outcome = "date_confirmed"; state.facts.Dispatch = text; return "Thank you. Could you share the vehicle number?"; }
    return v ? "Noted the vehicle number. Thank you!" : "Could you confirm the dispatch date for PO-2026-00187?";
  }

  if (/reject|damage|defect|problem/.test(t)) { state.outcome = "complaint"; state.facts.Issue = text; return "Sorry to hear that. How many pieces, and what was the defect? I'll raise a complaint with our quality team."; }
  state.outcome = "info_given";
  return "Glad to hear it. Thank you for the feedback!";
}

function CallSimulator({ agent }: { agent: AiAgent }) {
  const addCall = useAi((s) => s.addCall);
  const purpose = purposeOf(agent);
  const [phase, setPhase] = React.useState<"idle" | "ringing" | "connected" | "ended">("idle");
  const [lines, setLines] = React.useState<TranscriptLine[]>([]);
  const [input, setInput] = React.useState("");
  const [seconds, setSeconds] = React.useState(0);
  const [muted, setMuted] = React.useState(false);
  const [typing, setTyping] = React.useState(false);
  const [savedId, setSavedId] = React.useState<string | null>(null);
  const [sim, setSim] = React.useState<SimState>({ facts: {}, outcome: "info_given" });
  const timers = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const scroller = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (phase !== "connected") return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  React.useEffect(() => {
    const list = timers.current;
    return () => list.forEach(clearTimeout);
  }, []);

  React.useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [lines, typing]);

  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));

  const start = () => {
    setSim({ facts: {}, outcome: "info_given" });
    setLines([]); setSeconds(0); setSavedId(null); setPhase("ringing");
    later(() => {
      setPhase("connected");
      const greeting = (agent.greeting || "Hello, how can I help you?").replace("{contact}", "Test");
      setLines([{ from: "agent", at: 0, text: greeting }]);
    }, 1400);
  };

  const send = (text: string) => {
    const msg = text.trim();
    if (!msg || phase !== "connected") return;
    setInput("");
    setLines((l) => [...l, { from: "customer", at: seconds, text: msg }]);
    setTyping(true);
    const next: SimState = { facts: { ...sim.facts }, outcome: sim.outcome };
    const reply = agentReply(purpose, msg, next);
    setSim(next);
    later(() => {
      setTyping(false);
      setLines((l) => [...l, { from: "agent", at: seconds + 2, text: reply }]);
    }, 900);
  };

  const hangUp = () => {
    timers.current.forEach(clearTimeout);
    setTyping(false);
    setPhase("ended");
    if (lines.length < 2) return;
    const facts = Object.entries(sim.facts).map(([label, value]) => ({ label, value }));
    const call: Omit<AiCall, "id"> = {
      agentId: agent.id, direction: agent.kind === "voice_inbound" ? "inbound" : "outbound", name: "Test caller", company: "Test call (browser)", phone: "Browser",
      startedAt: aiNow(), durationSec: Math.max(seconds, 5), status: "completed", outcome: sim.outcome, sentiment: sim.outcome === "escalated" || sim.outcome === "complaint" ? "negative" : "neutral",
      language: agent.languages[0] ?? "en",
      summary: `Test call with ${agent.name}: ${lines.filter((l) => l.from === "customer").length} caller turns. Outcome: ${OUTCOME_LABEL[sim.outcome]}.${facts.length ? ` Captured ${facts.map((f) => `${f.label.toLowerCase()} ${f.value}`).join(", ")}.` : ""}`,
      transcript: lines, extracted: facts, actions: [], costInr: 0,
    };
    const id = addCall(call);
    setSavedId(id);
    toast.success("Test call saved to the call log");
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="flex h-[520px] flex-col overflow-hidden rounded-xl border border-line bg-surface-2">
        <header className="flex items-center gap-3 border-b border-line bg-[#111827] px-4 py-3 text-white">
          <span className={cn("flex size-9 items-center justify-center rounded-full [&_svg]:size-4", phase === "connected" ? "bg-success" : "bg-white/15")}><Phone /></span>
          <div className="flex-1">
            <div className="text-sm font-semibold">{agent.name}</div>
            <div className="text-xs text-white/60">
              {phase === "idle" && "Ready — you play the caller"}
              {phase === "ringing" && "Ringing…"}
              {phase === "connected" && <span className="tabular">{agent.voice} · {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</span>}
              {phase === "ended" && `Call ended · ${fmtDuration(seconds)}`}
            </div>
          </div>
          {phase === "connected" && (
            <>
              <button onClick={() => setMuted((m) => !m)} className={cn("flex size-9 items-center justify-center rounded-full [&_svg]:size-4", muted ? "bg-white text-[#111827]" : "bg-white/15 hover:bg-white/25")} aria-label={muted ? "Unmute" : "Mute"}>
                {muted ? <MicOff /> : <Mic />}
              </button>
              <button onClick={hangUp} className="flex size-9 items-center justify-center rounded-full bg-danger hover:bg-danger/85 [&_svg]:size-4" aria-label="Hang up"><PhoneOff /></button>
            </>
          )}
        </header>

        <div ref={scroller} className="flex-1 space-y-2.5 overflow-y-auto p-4">
          {phase === "idle" && lines.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <p className="max-w-sm text-sm text-ink-3">Start a test call and type what a {agent.kind === "voice_inbound" ? "caller" : "customer"} would say. The agent replies with its script — nothing is dialled.</p>
              <Button variant="primary" onClick={start}><Phone /> Start test call</Button>
            </div>
          )}
          {phase === "ringing" && <div className="flex h-full items-center justify-center gap-2 text-sm text-ink-3"><Loader2 className="size-4 animate-spin" /> Connecting…</div>}
          {lines.map((l, i) => (
            <div key={i} className={cn("flex", l.from === "agent" ? "justify-start" : "justify-end")}>
              <div className={cn("max-w-[78%] rounded-2xl px-3.5 py-2 text-sm shadow-xs", l.from === "agent" ? "rounded-bl-sm bg-surface text-ink" : "rounded-br-sm bg-primary-600 text-white")}>
                <div className={cn("mb-0.5 text-2xs font-semibold", l.from === "agent" ? "text-primary-700" : "text-white/70")}>{l.from === "agent" ? agent.name : "You (caller)"}</div>
                {l.text}
              </div>
            </div>
          ))}
          {typing && (
            <div className="flex"><div className="flex gap-1 rounded-2xl rounded-bl-sm bg-surface px-3.5 py-3 shadow-xs">{[0, 1, 2].map((d) => <span key={d} className="size-1.5 animate-bounce rounded-full bg-ink-3" style={{ animationDelay: `${d * 150}ms` }} />)}</div></div>
          )}
          {phase === "ended" && (
            <div className="flex flex-col items-center gap-2 pt-3 text-center text-sm">
              <span className="text-ink-3">Call ended.</span>
              {savedId ? <Link href={`/ai/calls/${savedId}`} className="font-medium text-primary-700 hover:underline">Open in call log →</Link> : <span className="text-xs text-ink-3">Too short to save.</span>}
              <Button size="sm" onClick={start}>New test call</Button>
            </div>
          )}
        </div>

        {phase === "connected" && (
          <div className="border-t border-line bg-surface p-3">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {QUICK[purpose].map((q) => <button key={q} onClick={() => send(q)} className="h-6 rounded-full border border-line-strong px-2.5 text-xs text-ink-2 hover:bg-surface-3">{q}</button>)}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="flex gap-2">
              <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder={muted ? "Muted — unmute to speak" : "Type what the caller says…"} disabled={muted} aria-label="Caller message" />
              <Button type="submit" variant="primary" disabled={!input.trim() || muted}><Send /></Button>
            </form>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <Card title="Captured so far">
          {Object.keys(sim.facts).length === 0 ? (
            <p className="text-xs text-ink-3">Details the agent picks up (quantity, dates, vehicle…) appear here.</p>
          ) : (
            <dl className="space-y-1.5 text-sm">
              {Object.entries(sim.facts).map(([k, v]) => <div key={k}><dt className="text-2xs text-ink-3">{k}</dt><dd className="font-medium">{v}</dd></div>)}
            </dl>
          )}
        </Card>
        <Card title="Likely outcome"><Badge tone="brand" dot={false}>{OUTCOME_LABEL[sim.outcome]}</Badge></Card>
        <Card title="Tools it can use">
          <ul className="space-y-1 text-xs text-ink-2">
            {agent.tools.length ? agent.tools.map((k) => <li key={k}>• {AGENT_TOOLS.find((t) => t.key === k)?.label ?? k}</li>) : <li className="text-ink-3">None — add some under Tools & guardrails.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}

/* ---------------- Dry run (automation agents) ---------------- */

const FAKE_RESULTS = ["Found 3 matching records", "Checked against price list & history", "Prepared draft document", "Queued for approval", "Notified owner on WhatsApp", "Logged in audit trail"];

function DryRun({ agent, automations }: { agent: AiAgent; automations: ReturnType<typeof useAi.getState>["automations"] }) {
  const steps = automations.flatMap((a) => [`Trigger: ${a.trigger.label}`, ...a.conditions.map((c) => `Check: ${c}`), ...a.steps]);
  const all = steps.length ? steps : ["Read instructions", ...agent.instructions.split("\n").filter(Boolean).slice(0, 4)];
  const [done, setDone] = React.useState(-1);
  const [running, setRunning] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setInterval> | null>(null);

  React.useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const run = () => {
    if (timer.current) clearInterval(timer.current);
    setDone(-1);
    setRunning(true);
    let i = -1;
    timer.current = setInterval(() => {
      i += 1;
      setDone(i);
      if (i >= all.length - 1) {
        if (timer.current) clearInterval(timer.current);
        setRunning(false);
        toast.success("Dry run finished", { description: "No ERP records were changed" });
      }
    }, 750);
  };

  const pct = all.length ? Math.round(((done + 1) / all.length) * 100) : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <Card
        title="Simulated run"
        action={<Button size="sm" variant="primary" onClick={run} disabled={running}>{running ? <Loader2 className="animate-spin" /> : <Play />} {done >= 0 && !running ? "Run again" : "Start dry run"}</Button>}
      >
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-primary-600 transition-all duration-500" style={{ width: `${pct}%` }} /></div>
        <ol className="space-y-2">
          {all.map((s, i) => {
            const state = i <= done ? "done" : i === done + 1 && running ? "running" : "todo";
            return (
              <li key={i} className={cn("flex items-start gap-2.5 rounded-lg px-2 py-1.5", state === "running" && "bg-primary-50")}>
                {state === "done" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : state === "running" ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-primary-600" /> : <Circle className="mt-0.5 size-4 shrink-0 text-ink-3/50" />}
                <div className="min-w-0">
                  <div className={cn("text-sm", state === "todo" && "text-ink-3")}>{s}</div>
                  {state === "done" && <div className="text-xs text-ink-3">{FAKE_RESULTS[i % FAKE_RESULTS.length]}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      </Card>
      <div className="space-y-3">
        <Card title="Automations">
          {automations.length ? (
            <ul className="space-y-2 text-sm">
              {automations.map((a) => (
                <li key={a.id}>
                  <Link href="/ai/automations" className="font-medium hover:text-primary-700 hover:underline">{a.name}</Link>
                  <div className="text-xs text-ink-3">{a.trigger.label} · {a.enabled ? "On" : "Off"}</div>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-ink-3">No automations yet — the dry run uses the agent&apos;s instructions.</p>}
        </Card>
        <Card title="About dry runs"><p className="text-xs text-ink-3">A dry run walks through every step with sample data. Nothing is created, posted or sent.</p></Card>
      </div>
    </div>
  );
}

/* ---------------- Activity ---------------- */

function ActivityTab({ calls, tasks }: { calls: AiCall[]; tasks: ReturnType<typeof useAi.getState>["tasks"] }) {
  if (!calls.length && !tasks.length) return <EmptyState icon={<Bot />} title="No activity yet" body="Calls and tasks this agent handles show up here." />;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {calls.length > 0 && (
        <Card title="Calls" bodyClassName="p-0">
          <ul className="divide-y divide-line">
            {calls.map((c) => (
              <li key={c.id}>
                <Link href={`/ai/calls/${c.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                  {c.direction === "inbound" ? <PhoneIncoming className="size-4 text-ink-3" /> : <PhoneOutgoing className="size-4 text-ink-3" />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{c.company ?? c.name}</div>
                    <div className="text-xs text-ink-3">{formatDateTime(c.startedAt)} · {fmtDuration(c.durationSec)}</div>
                  </div>
                  <Badge tone={c.status === "live" ? "success" : "neutral"} dot={false}>{c.status === "live" ? "Live" : OUTCOME_LABEL[c.outcome]}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {tasks.length > 0 && (
        <Card title="Tasks" bodyClassName="p-0">
          <ul className="divide-y divide-line">
            {tasks.map((t) => (
              <li key={t.id}>
                <Link href="/ai/tasks" className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                  <Workflow className="size-4 text-ink-3" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{t.title}</div>
                    <div className="text-xs text-ink-3">{formatDateTime(t.createdAt)}{t.amount ? ` · ${formatINR0(t.amount)}` : ""}</div>
                  </div>
                  <Badge tone={t.status === "pending_approval" ? "warning" : t.status === "failed" || t.status === "rejected" ? "danger" : "success"} dot={false}>{t.status.replace("_", " ")}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/* ---------------- Performance ---------------- */

const DAYS = ["26 Sep", "27 Sep", "28 Sep", "29 Sep", "30 Sep", "1 Oct", "2 Oct"];
const SHAPE = [0.12, 0.15, 0.05, 0.16, 0.18, 0.17, 0.17];

function PerformanceTab({ agent, calls }: { agent: AiAgent; calls: AiCall[] }) {
  const voice = agent.kind !== "automation";
  const data = DAYS.map((d, i) => {
    const total = i === DAYS.length - 1 ? agent.stats.today : Math.round(agent.stats.week * SHAPE[i]);
    return { day: d, total, success: Math.round((total * agent.stats.successRate) / 100) };
  });
  const answered = calls.filter((c) => c.durationSec > 0);
  const avg = answered.length ? Math.round(answered.reduce((a, c) => a + c.durationSec, 0) / answered.length) : agent.stats.avgHandleSec ?? 0;
  const cost = calls.reduce((a, c) => a + c.costInr, 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          [voice ? "Calls this week" : "Runs this week", agent.stats.week],
          ["Success rate", `${agent.stats.successRate}%`],
          [voice ? "Avg handle time" : "Hours saved", voice ? fmtDuration(avg) : `${agent.stats.hoursSaved} h`],
          [voice ? "Call cost (logged)" : "Escalations", voice ? formatINR0(cost) : calls.filter((c) => c.outcome === "escalated").length],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-xl border border-line bg-surface p-3.5 shadow-xs">
            <div className="text-xs text-ink-3">{l}</div>
            <div className="tabular mt-1 text-xl font-semibold">{v}</div>
          </div>
        ))}
      </div>
      <Card title="Last 7 days" bodyClassName="h-[260px] p-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
            <XAxis dataKey="day" tick={{ fontSize: 11 }} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={30} />
            <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} />
            <Bar dataKey="total" name={voice ? "Calls" : "Runs"} fill="#c7d2fe" radius={[4, 4, 0, 0]} />
            <Bar dataKey="success" name="Successful" fill="#4f46e5" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </Card>
      <p className="text-xs text-ink-3">Sample numbers for the preview build.</p>
    </div>
  );
}
