"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  Bot, CheckCircle2, CircleAlert, Clock, Copy, ExternalLink, Headphones, Inbox, Pause, Phone, PhoneCall, PhoneIncoming,
  PhoneOutgoing, Play, Radio, Sparkles, UserRound, Hand,
} from "lucide-react";
import { toast } from "sonner";
import { CallStatusBadge, OUTCOME_TONE, SENTIMENT } from "@/components/ai/call-ui";
import { Banner, Card, EmptyState, FormPage } from "@/components/erp/form-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type AiCall, fmtDuration, LANG_LABEL, OUTCOME_LABEL, type TranscriptLine, useAi } from "@/lib/store/ai";
import { ROLES, useApp } from "@/lib/store/app";
import { cn, formatDateTime } from "@/lib/utils";

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** Deterministic pseudo-random waveform so a call always draws the same shape. */
function waveform(seed: string, n = 96) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return Array.from({ length: n }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    const base = 0.25 + ((h >>> 8) % 1000) / 1000 * 0.75;
    return Math.max(0.12, base * (0.55 + 0.45 * Math.sin(i / 5)));
  });
}

function RecordingPlayer({ call, pos, setPos }: { call: AiCall; pos: number; setPos: (n: number | ((p: number) => number)) => void }) {
  const total = Math.max(call.durationSec, (call.transcript.at(-1)?.at ?? 0) + 6, 10);
  const [playing, setPlaying] = React.useState(false);
  const [speed, setSpeed] = React.useState<1 | 1.5 | 2>(1);
  const bars = React.useMemo(() => waveform(call.id), [call.id]);

  React.useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setPos((p) => {
        const next = p + 0.25 * speed;
        if (next >= total) {
          setPlaying(false);
          return total;
        }
        return next;
      });
    }, 250);
    return () => clearInterval(t);
  }, [playing, speed, total, setPos]);

  const pct = Math.min(1, pos / total);
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-xs">
      <div className="flex items-center gap-3">
        <Button
          variant="primary"
          size="icon"
          aria-label={playing ? "Pause recording" : "Play recording"}
          onClick={() => { if (pos >= total) setPos(0); setPlaying((p) => !p); }}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <button
          type="button"
          className="flex h-12 flex-1 items-center gap-[2px]"
          aria-label="Seek recording"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setPos(((e.clientX - r.left) / r.width) * total);
          }}
        >
          {bars.map((b, i) => (
            <span
              key={i}
              className={cn("flex-1 rounded-full", i / bars.length <= pct ? "bg-primary-600" : "bg-line-strong")}
              style={{ height: `${Math.round(b * 100)}%` }}
            />
          ))}
        </button>
        <span className="tabular w-24 text-right text-xs text-ink-2">{mmss(pos)} / {mmss(total)}</span>
        <div className="flex rounded-md border border-line-strong p-0.5 text-xs" role="group" aria-label="Playback speed">
          {([1, 1.5, 2] as const).map((s) => (
            <button key={s} onClick={() => setSpeed(s)} aria-pressed={speed === s} className={cn("h-6 rounded px-2 font-medium", speed === s ? "bg-primary-600 text-white" : "text-ink-2 hover:bg-surface-3")}>
              {s}×
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-2xs text-ink-3">Preview player. Real recordings appear here once a phone provider is connected in AI settings.</p>
    </div>
  );
}

const SPEAKER: Record<TranscriptLine["from"], { label: string; icon: React.ReactNode; bubble: string }> = {
  agent: { label: "AI agent", icon: <Bot className="size-3.5" />, bubble: "bg-primary-50 border-primary-100" },
  customer: { label: "Caller", icon: <UserRound className="size-3.5" />, bubble: "bg-surface-2 border-line" },
  staff: { label: "Staff", icon: <Headphones className="size-3.5" />, bubble: "bg-warning-bg border-warning/20" },
};

export default function AiCallDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const call = useAi((s) => s.calls.find((c) => c.id === id));
  const agent = useAi((s) => s.agents.find((a) => a.id === call?.agentId));
  const enquiries = useAi((s) => s.enquiries);
  const addEnquiry = useAi((s) => s.addEnquiry);
  const isLive = useAi((s) => s.mode === "api");
  const placeCall = useAi((s) => s.placeCall);
  // The same agent if it makes calls, else any outbound agent that is live.
  const caller = useAi((s) => s.agents.find((a) => a.id === call?.agentId && a.kind === "voice_outbound" && a.status === "live") ?? s.agents.find((a) => a.kind === "voice_outbound" && a.status === "live"));
  const user = ROLES[useApp((s) => s.role)].user;
  const [pos, setPos] = React.useState(0);
  const [reviewed, setReviewed] = React.useState(false);

  if (!call) {
    return (
      <FormPage crumbs={[{ label: "AI Agents", href: "/ai" }, { label: "Call log", href: "/ai/calls" }, { label: "Not found" }]}>
        <EmptyState icon={<Inbox />} title="Call not found" body="It may have been removed or the link is wrong." action={<Button onClick={() => router.push("/ai/calls")}>Back to call log</Button>} />
      </FormPage>
    );
  }

  const live = call.status === "live";
  const linkedEnquiry = enquiries.find((e) => e.callId === call.id);
  const field = (label: string) => call.extracted.find((x) => x.label.toLowerCase().startsWith(label.toLowerCase()))?.value ?? "";
  const activeLine = [...call.transcript].reverse().find((l) => l.at <= pos);

  const createEnquiry = () => {
    const qtyText = field("Quantity") || field("Volume");
    const qty = Number(qtyText.replace(/[^\d]/g, "")) || 0;
    addEnquiry({
      source: "call", callId: call.id, company: (field("Company") || call.company || call.name).replace(/\s*\(new\)$/, ""),
      contact: call.name, phone: call.phone, email: field("Email") || undefined, city: (field("Ship to") || "").split(",")[0],
      product: field("Part") || "To be confirmed", spec: [field("Material"), field("Samples") && `Samples: ${field("Samples")}`].filter(Boolean).join(" · ") || "From call",
      qty, uom: qtyText.includes("month") ? "nos / month" : "nos", requiredBy: isLive ? "" : "2026-10-31", status: "new", score: 60,
      aiNote: call.summary, estValue: 0, assignedTo: user,
    });
    toast.success("Enquiry created from this call");
    router.push("/ai/enquiries");
  };

  return (
    <FormPage
      crumbs={[{ label: "AI Agents", href: "/ai" }, { label: "Call log", href: "/ai/calls" }, { label: `${call.name} · ${formatDateTime(call.startedAt)}` }]}
      actions={
        <>
          {live ? !isLive && (
            <>
              <Button variant="primary" onClick={() => toast("Listening in", { description: "You can hear the call; the caller cannot hear you." })}><Headphones /> Listen in</Button>
              <Button onClick={() => toast.success("Call transferred to you", { description: "The AI agent has left the call." })}><Hand /> Take over call</Button>
            </>
          ) : (
            <Button variant="primary" disabled={isLive && !caller} onClick={() => { if (!isLive) { toast.success(`Calling ${call.name}`, { description: `${agent?.name ?? "Agent"} will call ${call.phone} now` }); return; } placeCall({ agentId: caller!.id, callId: call.id }).then(() => toast.success(`${caller!.name} is calling ${call.name}`), (e) => toast.error(e instanceof Error ? e.message : "Could not call")); }}><PhoneCall /> Call back now</Button>
          )}
          {linkedEnquiry ? (
            <Button onClick={() => router.push("/ai/enquiries")}><ExternalLink /> {linkedEnquiry.number}</Button>
          ) : (
            !live && <Button onClick={createEnquiry}><Sparkles /> Create enquiry</Button>
          )}
          <Button variant="ghost" disabled={reviewed} onClick={() => { setReviewed(true); toast.success("Marked as reviewed"); }}>
            <CheckCircle2 /> {reviewed ? "Reviewed" : "Mark reviewed"}
          </Button>
        </>
      }
      status={<CallStatusBadge status={call.status} />}
      banner={live ? <Banner tone="danger" icon={<Radio />}>Live call in progress — {agent?.name} is talking to {call.name}. Transcript updates as they speak.</Banner> : undefined}
    >
      <div className="space-y-4">
        {/* Header */}
        <section className="rounded-xl border border-line bg-surface p-5 shadow-xs">
          <div className="flex flex-wrap items-start gap-4">
            <span className={cn("flex size-11 items-center justify-center rounded-full", call.direction === "inbound" ? "bg-info-bg text-info" : "bg-progress-bg text-progress")}>
              {call.direction === "inbound" ? <PhoneIncoming className="size-5" /> : <PhoneOutgoing className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold">{call.name}</h1>
              <div className="text-sm text-ink-2">{call.company ?? "Unknown company"}</div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
                <span className="flex items-center gap-1"><Phone className="size-3" />{call.phone}
                  <button aria-label="Copy number" onClick={() => navigator.clipboard.writeText(call.phone).then(() => toast.success("Number copied"), () => undefined)}><Copy className="size-3 hover:text-ink" /></button>
                </span>
                <span>{call.direction === "inbound" ? "Inbound" : "Outbound"}</span>
                <span className="flex items-center gap-1"><Clock className="size-3" />{formatDateTime(call.startedAt)}</span>
                <span>{live ? "On call" : fmtDuration(call.durationSec)}</span>
                <span>{LANG_LABEL[call.language]}</span>
                <span>₹{call.costInr}</span>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              {agent && <Link href={`/ai/agents/${agent.id}`} className="flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline"><Bot className="size-4" />{agent.name}</Link>}
              <div className="flex flex-wrap justify-end gap-1.5">
                {!live && <Badge tone={OUTCOME_TONE[call.outcome]} dot={false}>{OUTCOME_LABEL[call.outcome]}</Badge>}
                <Badge tone="neutral"><span className={cn("size-1.5 rounded-full", SENTIMENT[call.sentiment].dot)} />{SENTIMENT[call.sentiment].label}</Badge>
                {call.campaignId && <Link href="/ai/campaigns"><Badge tone="info" dot={false}>Campaign</Badge></Link>}
              </div>
            </div>
          </div>
        </section>

        {call.status !== "missed" && call.status !== "failed" && !live && <RecordingPlayer call={call} pos={pos} setPos={setPos} />}

        <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
          <div className="space-y-4">
            <Card title={<span className="flex items-center gap-1.5"><Sparkles className="size-4 text-primary-600" /> AI summary</span>}>
              <p className="text-sm leading-relaxed">{call.summary}</p>
            </Card>

            <Card title="Transcript" action={<span className="text-xs text-ink-3">{call.transcript.length} lines · click a line to jump</span>} bodyClassName="p-0">
              {call.transcript.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-ink-3">No conversation — {call.status === "failed" ? "the call did not connect" : "the caller did not speak"}.</p>
              ) : (
                <ol className="space-y-3 p-4">
                  {call.transcript.map((l, i) => {
                    const sp = SPEAKER[l.from];
                    const mine = l.from === "agent";
                    return (
                      <li key={i} className={cn("flex", mine ? "justify-start" : "justify-end")}>
                        <button
                          type="button"
                          onClick={() => setPos(l.at)}
                          className={cn(
                            "max-w-[80%] rounded-xl border px-3 py-2 text-left text-sm transition-shadow hover:shadow-sm",
                            sp.bubble,
                            activeLine === l && pos > 0 && "ring-2 ring-primary-500/40",
                          )}
                        >
                          <span className="mb-0.5 flex items-center gap-1.5 text-2xs font-medium text-ink-3">{sp.icon}{sp.label} · {mmss(l.at)}</span>
                          {l.text}
                        </button>
                      </li>
                    );
                  })}
                  {live && (
                    <li className="flex items-center gap-2 text-xs text-ink-3"><span className="size-2 animate-pulse rounded-full bg-danger" /> Listening…</li>
                  )}
                </ol>
              )}
            </Card>
          </div>

          <div className="space-y-4">
            <Card title="Extracted details">
              {call.extracted.length === 0 ? (
                <p className="text-sm text-ink-3">Nothing extracted from this call.</p>
              ) : (
                <dl className="space-y-2 text-sm">
                  {call.extracted.map((x) => (
                    <div key={x.label} className="flex justify-between gap-3">
                      <dt className="text-ink-3">{x.label}</dt>
                      <dd className="text-right font-medium">{x.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </Card>

            <Card title="Actions taken in ERP">
              {call.actions.length === 0 ? (
                <p className="text-sm text-ink-3">No ERP actions.</p>
              ) : (
                <ul className="space-y-2.5">
                  {call.actions.map((a) => (
                    <li key={a.label} className="flex items-start gap-2 text-sm">
                      {a.status === "done" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                        : a.status === "pending_approval" ? <Clock className="mt-0.5 size-4 shrink-0 text-warning" />
                          : <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" />}
                      <div className="min-w-0">
                        {a.href ? <Link href={a.href} className="hover:text-primary-700 hover:underline">{a.label}</Link> : a.label}
                        {a.status === "pending_approval" && <div className="text-2xs text-warning">Waiting for approval</div>}
                        {a.status === "failed" && <div className="text-2xs text-danger">Failed</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </div>
    </FormPage>
  );
}
