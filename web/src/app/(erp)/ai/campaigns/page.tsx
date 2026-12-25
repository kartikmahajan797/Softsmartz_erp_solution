"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarClock, Megaphone, Pause, Play, Plus, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { EmptyState } from "@/components/erp/form-view";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Dialog, Sheet } from "@/components/ui/overlay";
import { parties } from "@/lib/data/masters";
import {
  type AiCampaign, aiNow, CAMPAIGN_PURPOSE_LABEL, type CampaignStatus, type CampaignTarget, type TargetStatus, useAi,
} from "@/lib/store/ai";
import { useRole } from "@/lib/store/app";
import { cn, formatDateTime, formatINR, formatLakh } from "@/lib/utils";
import { liveTargets } from "@/lib/campaign-targets";

const STATUS: Record<CampaignStatus, { tone: Tone; label: string }> = {
  running: { tone: "success", label: "Running" },
  scheduled: { tone: "info", label: "Scheduled" },
  paused: { tone: "warning", label: "Paused" },
  completed: { tone: "neutral", label: "Completed" },
  draft: { tone: "neutral", label: "Draft" },
};

const TARGET: Record<TargetStatus, { tone: Tone; label: string }> = {
  queued: { tone: "neutral", label: "Queued" },
  calling: { tone: "danger", label: "Calling" },
  done: { tone: "success", label: "Done" },
  no_answer: { tone: "warning", label: "No answer" },
  failed: { tone: "danger", label: "Failed" },
  dnd: { tone: "progress", label: "DND" },
  skipped: { tone: "neutral", label: "Skipped" },
};

type Purpose = AiCampaign["purpose"];

const AUDIENCES: { key: string; label: string; purpose: Purpose }[] = [
  { key: "overdue7", label: "Invoices overdue > 7 days", purpose: "payment" },
  { key: "due3", label: "Invoices due in next 3 days", purpose: "payment" },
  { key: "dispatched", label: "Orders dispatched today", purpose: "order_update" },
  { key: "delayed", label: "Orders delayed > 2 days", purpose: "order_update" },
  { key: "po2", label: "PO lines due in 2 days", purpose: "vendor" },
  { key: "jw", label: "Job-work challans pending return", purpose: "vendor" },
  { key: "delivered3", label: "Deliveries 3 days ago", purpose: "feedback" },
];

const stats = (c: AiCampaign) => {
  const total = c.targets.length;
  const finished = c.targets.filter((t) => !["queued", "calling"].includes(t.status)).length;
  const connected = c.targets.filter((t) => t.status === "done").length;
  const attempted = c.targets.filter((t) => t.attempts > 0).length;
  const promised = c.targets.filter((t) => t.status === "done" && t.result?.toLowerCase().includes("promise")).reduce((a, t) => a + (t.amount ?? 0), 0);
  const value = c.targets.reduce((a, t) => a + (t.amount ?? 0), 0);
  return { total, finished, connected, attempted, promised, value, connectRate: attempted ? Math.round((connected / attempted) * 100) : 0 };
};

/** Sample audience built from the party master for the preview. */
function previewTargets(purpose: Purpose): CampaignTarget[] {
  const pool = parties.filter((p) => (purpose === "vendor" ? p.type.includes("vendor") || p.type.includes("job_worker") : p.type.includes("customer")));
  return pool.map((p, i) => ({
    id: `new_${p.id}`,
    name: p.contact,
    company: p.name,
    phone: p.phone,
    ref: purpose === "payment" ? `INV/26-27/04${String(20 + i).padStart(2, "0")}`
      : purpose === "vendor" ? `PO-2026-00${190 + i}`
        : `SO-2026-00${236 + i}`,
    amount: purpose === "payment" ? Math.round((p.outstanding || 50000) * 0.4) : undefined,
    status: "queued",
    attempts: 0,
  }));
}

export default function AiCampaignsPage() {
  const campaigns = useAi((s) => s.campaigns);
  const agents = useAi((s) => s.agents);
  const setStatus = useAi((s) => s.setCampaignStatus);
  const [tab, setTab] = React.useState<"active" | "all">("active");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const rows = campaigns.filter((c) => tab === "all" || ["running", "scheduled", "paused", "draft"].includes(c.status));
  const open = campaigns.find((c) => c.id === openId);

  const act = (c: AiCampaign, next: CampaignStatus, msg: string) => {
    setStatus(c.id, next);
    toast.success(msg, { description: c.name });
  };

  const running = campaigns.filter((c) => c.status === "running");
  const queued = running.reduce((a, c) => a + c.targets.filter((t) => t.status === "queued").length, 0);
  const promised = campaigns.reduce((a, c) => a + stats(c).promised, 0);

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <Breadcrumbs items={[{ label: "AI Agents", href: "/ai" }, { label: "Call campaigns" }]} />
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-md border border-line-strong p-0.5 text-sm" role="tablist">
            {(["active", "all"] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn("h-7 rounded px-3 font-medium", tab === t ? "bg-primary-600 text-white" : "text-ink-2 hover:bg-surface-3")}>
                {t === "active" ? "Active" : "All"}
              </button>
            ))}
          </div>
          <Button variant="primary" onClick={() => setCreating(true)}><Plus /> New campaign</Button>
        </div>
      </div>

      <div className="space-y-4 p-3 sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: "Running now", value: running.length, hint: `${queued} calls queued` },
            { label: "Calls placed", value: campaigns.reduce((a, c) => a + stats(c).attempted, 0), hint: "Across all campaigns" },
            { label: "Connected", value: `${(() => { const a = campaigns.reduce((x, c) => x + stats(c).attempted, 0); const d = campaigns.reduce((x, c) => x + stats(c).connected, 0); return a ? Math.round((d / a) * 100) : 0; })()}%`, hint: "Of attempted calls" },
            { label: "Payment promised", value: formatLakh(promised), hint: "Promise-to-pay captured" },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-line bg-surface px-4 py-3 shadow-xs">
              <div className="text-xs text-ink-3">{s.label}</div>
              <div className="tabular mt-1 text-xl font-semibold">{s.value}</div>
              <div className="text-2xs text-ink-3">{s.hint}</div>
            </div>
          ))}
        </div>

        {rows.length === 0 ? (
          <EmptyState icon={<Megaphone />} title="No campaigns" body="Create a campaign to have an outbound agent call a list of customers or vendors." action={<Button variant="primary" onClick={() => setCreating(true)}><Plus /> New campaign</Button>} />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {rows.map((c) => {
              const s = stats(c);
              const pct = s.total ? Math.round((s.finished / s.total) * 100) : 0;
              return (
                <article key={c.id} className="flex flex-col rounded-xl border border-line bg-surface shadow-xs">
                  <button className="flex-1 p-4 text-left hover:bg-surface-2/60" onClick={() => setOpenId(c.id)}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{c.name}</div>
                        <div className="mt-0.5 text-xs text-ink-3">{CAMPAIGN_PURPOSE_LABEL[c.purpose]} · {agentName(c.agentId)}</div>
                      </div>
                      <Badge tone={STATUS[c.status].tone} className={cn(c.status === "running" && "[&>span]:animate-pulse")}>{STATUS[c.status].label}</Badge>
                    </div>
                    <div className="mt-3 text-xs text-ink-2">{c.audience}</div>
                    <div className="mt-3">
                      <div className="flex justify-between text-2xs text-ink-3"><span>{s.finished} of {s.total} done</span><span>{pct}%</span></div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-primary-600" style={{ width: `${pct}%` }} /></div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
                      <span className="flex items-center gap-1"><Users className="size-3.5 text-ink-3" />{s.total} contacts</span>
                      <span>{s.connectRate}% connected</span>
                      {c.purpose === "payment" && <span>{formatLakh(s.promised)} promised of {formatLakh(s.value)}</span>}
                      <span className="flex items-center gap-1"><CalendarClock className="size-3.5 text-ink-3" />{formatDateTime(c.startAt)} · {c.window.from}–{c.window.to}</span>
                    </div>
                  </button>
                  <footer className="flex items-center gap-2 border-t border-line px-4 py-2">
                    <span className="mr-auto text-2xs text-ink-3">By {c.createdBy}</span>
                    {c.status === "running" && <Button size="sm" onClick={() => act(c, "paused", "Campaign paused")}><Pause /> Pause</Button>}
                    {c.status === "paused" && <Button size="sm" variant="primary" onClick={() => act(c, "running", "Campaign resumed")}><Play /> Resume</Button>}
                    {(c.status === "draft" || c.status === "scheduled") && (
                      <Button size="sm" variant="primary" disabled={!c.targets.length} onClick={() => act(c, "running", "Campaign started")}><Play /> Start now</Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setOpenId(c.id)}>View calls</Button>
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {open && <CampaignSheet key={open.id} campaign={open} agentName={agentName(open.agentId)} onClose={() => setOpenId(null)} />}
      {creating && <NewCampaignDialog onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenId(id); }} />}
    </div>
  );
}

function CampaignSheet({ campaign: c, agentName, onClose }: { campaign: AiCampaign; agentName: string; onClose: () => void }) {
  const settings = useAi((s) => s.settings);
  const s = stats(c);
  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }} title={c.name} width={760}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
          <span className="text-ink-2">{CAMPAIGN_PURPOSE_LABEL[c.purpose]} · <Link href={`/ai/agents/${c.agentId}`} className="text-primary-700 hover:underline">{agentName}</Link></span>
        </div>
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-surface-2 p-3 text-sm sm:grid-cols-4">
          <div><dt className="text-2xs text-ink-3">Contacts</dt><dd className="font-semibold">{s.total}</dd></div>
          <div><dt className="text-2xs text-ink-3">Done</dt><dd className="font-semibold">{s.finished}</dd></div>
          <div><dt className="text-2xs text-ink-3">Connected</dt><dd className="font-semibold">{s.connectRate}%</dd></div>
          <div><dt className="text-2xs text-ink-3">Max attempts</dt><dd className="font-semibold">{c.maxAttempts}</dd></div>
        </dl>

        {c.targets.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-3">No contacts yet. The audience is built when the campaign starts.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="bg-surface-2 text-xs text-ink-3">
                  {["Contact", "Phone", "Reference", "Amount", "Tries", "Status", "Result"].map((h) => (
                    <th key={h} className={cn("h-9 px-3 font-semibold", h === "Amount" || h === "Tries" ? "text-right" : "text-left")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {c.targets.map((t) => (
                  <tr key={t.id} className="border-t border-line">
                    <td className="px-3 py-2"><div className="font-medium">{t.name}</div><div className="text-2xs text-ink-3">{t.company}</div></td>
                    <td className="px-3 py-2 whitespace-nowrap text-ink-2">{t.phone}</td>
                    <td className="px-3 py-2 font-mono text-xs">{t.ref}</td>
                    <td className="tabular px-3 py-2 text-right">{t.amount ? formatINR(t.amount) : "—"}</td>
                    <td className="tabular px-3 py-2 text-right">{t.attempts}</td>
                    <td className="px-3 py-2"><Badge tone={TARGET[t.status].tone} className={cn(t.status === "calling" && "animate-pulse")}>{TARGET[t.status].label}</Badge></td>
                    <td className="px-3 py-2 text-xs">
                      {t.callId ? <Link href={`/ai/calls/${t.callId}`} className="text-primary-700 hover:underline">{t.result ?? "Open call"}</Link> : <span className="text-ink-2">{t.result ?? "—"}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex gap-2 rounded-lg border border-line bg-surface-2 p-3 text-xs text-ink-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
          <div>
            Calls only between {c.window.from}–{c.window.to} (company window {settings.callingWindow.from}–{settings.callingWindow.to}, {settings.callingDays.join(", ")}).
            {settings.respectDnd ? " Numbers on the TRAI DND registry are skipped and get WhatsApp instead." : " DND check is off."}
            {settings.announceAi ? " The agent says it is an AI assistant at the start of every call." : ""}
            {settings.recordCalls ? ` Calls are recorded and kept ${settings.retentionDays} days.` : ""}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

function NewCampaignDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const allAgents = useAi((s) => s.agents);
  const agents = allAgents.filter((a) => a.kind === "voice_outbound");
  const addCampaign = useAi((s) => s.addCampaign);
  const settings = useAi((s) => s.settings);
  const user = useRole().user;

  const [name, setName] = React.useState("");
  const [agentId, setAgentId] = React.useState(agents[0]?.id ?? "");
  const [purpose, setPurpose] = React.useState<Purpose>("payment");
  const [audience, setAudience] = React.useState(AUDIENCES[0].key);
  const [date, setDate] = React.useState(() => aiNow().slice(0, 10));
  const [time, setTime] = React.useState("10:30");
  const [from, setFrom] = React.useState(settings.callingWindow.from);
  const [to, setTo] = React.useState(settings.callingWindow.to);
  const [attempts, setAttempts] = React.useState("3");
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const isLive = useAi((s) => s.mode === "api");
  const targets = React.useMemo(() => (isLive ? liveTargets(audience) : previewTargets(purpose)), [isLive, audience, purpose]);
  const audienceLabel = AUDIENCES.find((a) => a.key === audience)?.label ?? "";

  const choosePurpose = (p: Purpose) => {
    setPurpose(p);
    const first = AUDIENCES.find((a) => a.purpose === p);
    if (first) setAudience(first.key);
  };

  const save = (start: boolean) => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = "Required";
    if (!agentId) e.agent = "Choose an outbound agent";
    if (isLive && !targets.length) e.name = "Nobody is in this audience today";
    if (from >= to) e.window = "End must be after start";
    if (from < settings.callingWindow.from || to > settings.callingWindow.to) e.window = `Must be within ${settings.callingWindow.from}–${settings.callingWindow.to} (AI settings)`;
    setErrors(e);
    if (Object.keys(e).length) return;
    const id = addCampaign({
      name: name.trim(), agentId, purpose, status: start ? "running" : "scheduled", audience: audienceLabel,
      startAt: start && isLive ? aiNow() : `${date}T${time}:00`, window: { from, to }, maxAttempts: Number(attempts), createdBy: user, targets,
    });
    toast.success(start ? "Campaign started" : "Campaign scheduled", { description: `${targets.length} contacts · ${formatDateTime(`${date}T${time}:00`)}` });
    onCreated(id);
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title="New call campaign"
      description="An outbound AI agent calls everyone in the audience within your calling window"
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button onClick={() => save(false)}><CalendarClock /> Schedule</Button>
          <Button variant="primary" onClick={() => save(true)}><Play /> Start now</Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Campaign name" required layout="vertical" htmlFor="nc-n" error={errors.name} className="sm:col-span-2">
          <Input id="nc-n" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Overdue > 7 days · October week 2" aria-invalid={!!errors.name} />
        </Field>
        <Field label="Purpose" layout="vertical" htmlFor="nc-p">
          <Select id="nc-p" value={purpose} onChange={(e) => choosePurpose(e.target.value as Purpose)}>
            {(Object.keys(CAMPAIGN_PURPOSE_LABEL) as Purpose[]).map((p) => <option key={p} value={p}>{CAMPAIGN_PURPOSE_LABEL[p]}</option>)}
          </Select>
        </Field>
        <Field label="Agent" required layout="vertical" htmlFor="nc-a" error={errors.agent}>
          <Select id="nc-a" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.status !== "live" ? ` (${a.status})` : ""}</option>)}
          </Select>
        </Field>
        <Field label="Audience" layout="vertical" htmlFor="nc-au" className="sm:col-span-2">
          <Select id="nc-au" value={audience} onChange={(e) => setAudience(e.target.value)}>
            {AUDIENCES.filter((a) => a.purpose === purpose).map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
          </Select>
        </Field>
        <Field label="Start date" layout="vertical" htmlFor="nc-d">
          <Input id="nc-d" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Start time" layout="vertical" htmlFor="nc-t">
          <Input id="nc-t" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        <Field label="Calling window" layout="vertical" htmlFor="nc-wf" error={errors.window}>
          <div className="flex items-center gap-2">
            <Input id="nc-wf" type="time" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <span className="text-ink-3">to</span>
            <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
          </div>
        </Field>
        <Field label="Max attempts per contact" layout="vertical" htmlFor="nc-m">
          <Select id="nc-m" value={attempts} onChange={(e) => setAttempts(e.target.value)}>
            {["1", "2", "3", "4"].map((n) => <option key={n}>{n}</option>)}
          </Select>
        </Field>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-medium">Preview · {targets.length} contacts</span>
          {purpose === "payment" && <span className="text-ink-3">Total {formatINR(targets.reduce((a, t) => a + (t.amount ?? 0), 0))}</span>}
        </div>
        <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
          {targets.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
              <span className="min-w-0 truncate"><span className="font-medium">{t.company}</span> <span className="text-ink-3">· {t.name}</span></span>
              <span className="shrink-0 font-mono text-2xs text-ink-3">{t.ref}{t.amount ? ` · ${formatINR(t.amount)}` : ""}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-2xs text-ink-3">{isLive ? "People without a phone number are left out. " : settings.respectDnd ? "DND numbers will be skipped and sent WhatsApp instead. " : ""}{!isLive && "Contacts are re-checked when the campaign starts."}</p>
      </div>
    </Dialog>
  );
}
