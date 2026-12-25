"use client";

import * as React from "react";
import { CheckCircle2, Loader2, Play, RotateCcw, Send, Sparkles, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/erp/form-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { type AiAgent, type AiAutomation, useAi } from "@/lib/store/ai";
import { tenantApi } from "@/lib/tenant-sync";
import { cn } from "@/lib/utils";

/* Parts of the AI screens that work with the server: connections, questions, trying an agent, running automations. */

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function ConnectionsCard() {
  const c = useAi((s) => s.connections);
  const rows = [
    { on: c.claude, name: "Claude (AI model)", need: "ANTHROPIC_API_KEY" },
    { on: c.phone, name: "Twilio (phone calls)", need: "TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, PUBLIC_API_URL and the Claude key" },
    { on: c.whatsapp, name: "WhatsApp", need: "WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEMPLATE" },
  ];
  return (
    <Card title="Connections">
      <ul className="space-y-3">{rows.map((r) => (
        <li key={r.name} className="flex items-start gap-2.5">
          {r.on ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-ink-3" />}
          <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{r.name}</span>{!r.on && <span className="block text-xs break-words text-ink-3">Add to api/.env and restart the API: {r.need}</span>}</span>
          <Badge tone={r.on ? "success" : "neutral"}>{r.on ? "Connected" : "Not connected"}</Badge>
        </li>
      ))}</ul>
    </Card>
  );
}

export function AskCard() {
  const connected = useAi((s) => s.connections.claude);
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [reply, setReply] = React.useState<{ question: string; answer: string; sources: string[] } | null>(null);
  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = q.trim();
    if (!question) return;
    setBusy(true);
    try {
      setReply({ question, ...(await tenantApi<{ answer: string; sources: string[] }>("ai", "/ask", "POST", { question })) });
      setQ("");
    } catch (x) { toast.error(message(x)); } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="flex items-center gap-1.5"><Sparkles className="size-4 text-primary-600" /> Ask your data</span>}>
      <form onSubmit={(e) => void ask(e)} className="flex gap-2">
        <Input aria-label="Question" value={q} maxLength={1000} disabled={!connected || busy} onChange={(e) => setQ(e.target.value)} placeholder={connected ? "Kaun se order late hain? Which items are low?" : "Connect Claude in AI settings to ask questions"} />
        <Button type="submit" variant="primary" disabled={!connected || busy || !q.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Send />} Ask</Button>
      </form>
      {reply && (
        <div className="mt-3 rounded-lg bg-surface-2 p-3 text-sm" aria-live="polite">
          <p className="text-xs text-ink-3">{reply.question}</p>
          <p className="mt-1 whitespace-pre-wrap">{reply.answer}</p>
          {reply.sources.length > 0 && <p className="mt-2 text-xs text-ink-3">From: {reply.sources.join(", ")}</p>}
          <p className="mt-2 text-2xs text-ink-3">Written by AI. Check important figures in the document itself.</p>
        </div>
      )}
    </Card>
  );
}

/** Talk to an agent by typing. The agent sees no customer records here. */
export function LiveAgentTest({ agent }: { agent: AiAgent }) {
  const connected = useAi((s) => s.connections.claude);
  const first = React.useMemo(() => (agent.greeting ? [{ from: "agent" as const, text: agent.greeting }] : []), [agent.greeting]);
  const [lines, setLines] = React.useState<{ from: "agent" | "customer"; text: string }[]>(first);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [over, setOver] = React.useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const next = [...lines, { from: "customer" as const, text: text.trim() }];
    setLines(next);
    setText("");
    setBusy(true);
    try {
      const t = await tenantApi<{ say: string; end_call: boolean; transfer: boolean }>("ai", `/agents/${agent.id}/test`, "POST", { transcript: next });
      setLines([...next, { from: "agent", text: t.say }]);
      if (t.transfer) setOver("The agent would transfer this call to a person.");
      else if (t.end_call) setOver("The agent ended the call.");
    } catch (x) { toast.error(message(x)); setLines(lines); setText(text); } finally { setBusy(false); }
  };
  return (
    <Card title="Try this agent" action={<Button size="sm" onClick={() => { setLines(first); setOver(""); }}><RotateCcw /> Start again</Button>}>
      <p className="mb-3 text-xs text-ink-3">{connected ? "Type what a caller would say. Save changes in Setup first. No customer data is used." : "Connect Claude first: AI settings shows which key is needed."}</p>
      <ul className="max-h-96 space-y-2 overflow-y-auto" aria-live="polite">{lines.map((l, i) => (
        <li key={i} className={cn("w-fit max-w-[80%] rounded-lg px-3 py-2 text-sm", l.from === "agent" ? "bg-primary-50" : "ml-auto bg-surface-3")}>{l.text}</li>
      ))}</ul>
      {over ? <p className="mt-3 text-sm text-ink-2">{over}</p> : (
        <form onSubmit={(e) => void send(e)} className="mt-3 flex gap-2">
          <Input aria-label="What the caller says" value={text} maxLength={1500} disabled={!connected || busy} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" variant="primary" disabled={!connected || busy || !text.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Send />} Send</Button>
        </form>
      )}
    </Card>
  );
}

export function RunNow({ automation }: { automation: AiAutomation }) {
  const [busy, setBusy] = React.useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await tenantApi<{ found: number; added: number }>("ai", `/automations/${automation.id}/run`, "POST", {});
      await useAi.getState().loadTenant();
      toast.success(r.added ? `${r.added} new task${r.added > 1 ? "s" : ""}` : "Nothing new", { description: r.added ? "See Task approvals" : r.found ? "Everything found is already in Task approvals" : "No records need action" });
    } catch (x) { toast.error(message(x)); } finally { setBusy(false); }
  };
  return <Button size="sm" disabled={busy} onClick={() => void run()}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Run now</Button>;
}

export function LiveRun({ automations }: { automations: AiAutomation[] }) {
  return (
    <Card title="Run on your records">
      {automations.length === 0 ? <p className="text-sm text-ink-3">This agent has no working automation yet.</p> : (
        <ul className="space-y-3">{automations.map((a) => <li key={a.id} className="flex items-center justify-between gap-3"><span><span className="block text-sm font-medium">{a.name}</span><span className="block text-xs text-ink-3">{a.enabled ? a.trigger.label : "Off: runs only when you press Run now"}</span></span><RunNow automation={a} /></li>)}</ul>
      )}
      <p className="mt-3 text-xs text-ink-3">Findings go to Task approvals. Nothing is posted or sent until someone approves it.</p>
    </Card>
  );
}
