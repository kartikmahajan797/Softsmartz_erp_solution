"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ArrowRight, Bot, CheckCheck, Clock, IndianRupee, PhoneCall, PhoneIncoming, PhoneOutgoing, Sparkles, Workflow, XCircle } from "lucide-react";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { Card } from "@/components/erp/form-view";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { aiNow, type AiAgent, type CallOutcome, KIND_LABEL, OUTCOME_LABEL, useAi } from "@/lib/store/ai";
import { cn, formatDateTime, formatLakh } from "@/lib/utils";
import { AskCard } from "@/components/ai/live";

const STATUS_TONE: Record<AiAgent["status"], Tone> = { live: "success", paused: "warning", draft: "neutral" };

export default function AiOverviewPage() {
  const router = useRouter();
  const TODAY = aiNow().slice(0, 10);
  const isLive = useAi((s) => s.mode === "api");
  const agents = useAi((s) => s.agents);
  const calls = useAi((s) => s.calls);
  const enquiries = useAi((s) => s.enquiries);
  const tasks = useAi((s) => s.tasks);
  const campaigns = useAi((s) => s.campaigns);

  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? "Agent";
  const callsToday = calls.filter((c) => c.startedAt.startsWith(TODAY));
  const live = calls.filter((c) => c.status === "live");
  const enquiriesToday = enquiries.filter((e) => e.createdAt.startsWith(TODAY));
  const ptpValue = campaigns.flatMap((c) => c.targets).filter((t) => t.result?.toLowerCase().startsWith("promise")).reduce((a, t) => a + (t.amount ?? 0), 0);
  const automatedToday = tasks.filter((t) => t.createdAt.startsWith(TODAY) && t.status !== "failed").length;
  const hoursSaved = agents.reduce((a, x) => a + x.stats.hoursSaved, 0);
  const waiting = tasks.filter((t) => t.status === "pending_approval");

  const outcomes = (Object.keys(OUTCOME_LABEL) as CallOutcome[])
    .map((k) => ({ name: OUTCOME_LABEL[k], calls: calls.filter((c) => c.outcome === k && c.status !== "live").length }))
    .filter((o) => o.calls > 0);

  const attention = [
    ...waiting.map((t) => ({ key: t.id, tone: "warning" as Tone, icon: <CheckCheck />, title: t.title, body: `${agentName(t.agentId)} · waiting for approval`, href: "/ai/tasks" })),
    ...calls.filter((c) => c.outcome === "escalated" || c.outcome === "complaint" || (c.sentiment === "negative" && c.status !== "live")).map((c) => ({
      key: c.id, tone: "danger" as Tone, icon: <AlertTriangle />, title: `${c.company ?? c.name}: ${OUTCOME_LABEL[c.outcome]}`, body: c.summary, href: `/ai/calls/${c.id}`,
    })),
    ...tasks.filter((t) => t.status === "failed").map((t) => ({ key: t.id, tone: "danger" as Tone, icon: <XCircle />, title: t.title, body: t.detail, href: "/ai/tasks" })),
  ];

  const activity = [
    ...calls.map((c) => ({ id: c.id, at: c.startedAt, icon: c.direction === "inbound" ? <PhoneIncoming /> : <PhoneOutgoing />, title: `${agentName(c.agentId)} · ${c.company ?? c.name}`, body: c.status === "live" ? "Call in progress" : OUTCOME_LABEL[c.outcome], href: `/ai/calls/${c.id}` })),
    ...tasks.map((t) => ({ id: t.id, at: t.createdAt, icon: <Workflow />, title: `${agentName(t.agentId)} · ${t.title}`, body: t.status.replace("_", " "), href: "/ai/tasks" })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);

  const kpis = [
    { label: "Calls today", value: callsToday.length, hint: `${callsToday.filter((c) => c.direction === "inbound").length} inbound · ${callsToday.filter((c) => c.direction === "outbound").length} outbound`, icon: <PhoneCall /> },
    { label: "Enquiries captured", value: enquiriesToday.length, hint: `${enquiries.filter((e) => e.status === "new").length} new in inbox`, icon: <Sparkles />, href: "/ai/enquiries" },
    { label: "Promise-to-pay", value: formatLakh(ptpValue), hint: "From payment calls", icon: <IndianRupee /> },
    { label: "Tasks automated", value: automatedToday, hint: "Today", icon: <Workflow /> },
    { label: "Hours saved", value: `${hoursSaved} h`, hint: "This week, all agents", icon: <Clock /> },
    { label: "Approvals waiting", value: waiting.length, hint: "Human in the loop", icon: <CheckCheck />, href: "/ai/tasks", warn: waiting.length > 0 },
  ];

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <Breadcrumbs items={[{ label: "AI Agents" }]} />
        <div className="ml-auto flex gap-2">
          <Button onClick={() => router.push("/ai/calls")}>Call log</Button>
          <Button variant="primary" onClick={() => router.push("/ai/agents")}><Bot /> Manage agents</Button>
        </div>
      </div>

      <div className="space-y-4 p-3 sm:p-5">
        {isLive && <AskCard />}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {kpis.map((k) => {
            const body = (
              <div className={cn("h-full rounded-xl border bg-surface p-3.5 shadow-xs", k.warn ? "border-warning/40" : "border-line", k.href && "hover:border-primary-300")}>
                <div className="flex items-center gap-2 text-xs text-ink-3 [&_svg]:size-4">{k.icon}{k.label}</div>
                <div className="tabular mt-1.5 text-2xl font-semibold">{k.value}</div>
                <div className="mt-0.5 text-xs text-ink-3">{k.hint}</div>
              </div>
            );
            return k.href ? <Link key={k.label} href={k.href}>{body}</Link> : <div key={k.label}>{body}</div>;
          })}
        </div>

        <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
          <Card
            title={<span className="flex items-center gap-2">Live now <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-75" /><span className="relative inline-flex size-2 rounded-full bg-success" /></span></span>}
            action={<span className="text-xs text-ink-3">{live.length} active call{live.length === 1 ? "" : "s"}</span>}
          >
            {live.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-3">No calls in progress.</p>
            ) : (
              <div className="space-y-3">
                {live.map((c) => (
                  <Link key={c.id} href={`/ai/calls/${c.id}`} className="block rounded-lg border border-success/30 bg-success-bg/40 p-3 hover:border-success/60">
                    <div className="flex flex-wrap items-center gap-2">
                      <PhoneOutgoing className="size-4 text-success" />
                      <span className="font-medium">{c.company ?? c.name}</span>
                      <span className="text-xs text-ink-3">{c.name} · {c.phone}</span>
                      <Badge tone="success" className="ml-auto">{agentName(c.agentId)}</Badge>
                    </div>
                    <div className="mt-2 space-y-1">
                      {c.transcript.slice(-3).map((l, i) => (
                        <p key={i} className="text-xs"><span className={cn("font-semibold", l.from === "agent" ? "text-primary-700" : "text-ink-2")}>{l.from === "agent" ? "Agent" : "Customer"}:</span> <span className="text-ink-2">{l.text}</span></p>
                      ))}
                      <p className="flex items-center gap-1 text-xs text-ink-3"><span className="inline-flex gap-0.5">{[0, 1, 2].map((d) => <span key={d} className="size-1 animate-bounce rounded-full bg-ink-3" style={{ animationDelay: `${d * 150}ms` }} />)}</span> listening…</p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>

          <Card title="Calls by outcome" bodyClassName="h-[230px] p-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={outcomes} layout="vertical" margin={{ left: 20, right: 16, top: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--line)" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11 }} />
                <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} />
                <Bar dataKey="calls" fill="#4f46e5" radius={[0, 4, 4, 0]} barSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
        </div>

        <Card title="Agents" action={<Link href="/ai/agents" className="flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline">All agents <ArrowRight className="size-3.5" /></Link>}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {agents.map((a) => (
              <Link key={a.id} href={`/ai/agents/${a.id}`} className="rounded-lg border border-line p-3 hover:border-primary-300 hover:bg-surface-2">
                <div className="flex items-center gap-2">
                  <span className={cn("flex size-8 items-center justify-center rounded-lg text-white [&_svg]:size-4", a.kind === "automation" ? "bg-[#0f766e]" : "bg-[#4f46e5]")}>
                    {a.kind === "voice_inbound" ? <PhoneIncoming /> : a.kind === "voice_outbound" ? <PhoneOutgoing /> : <Workflow />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{a.name}</div>
                    <div className="text-2xs text-ink-3">{KIND_LABEL[a.kind]}</div>
                  </div>
                  <Badge tone={STATUS_TONE[a.status]}>{a.status === "live" ? "Live" : a.status === "paused" ? "Paused" : "Draft"}</Badge>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div><div className="tabular text-sm font-semibold">{a.stats.today}</div><div className="text-2xs text-ink-3">{a.kind === "automation" ? "tasks" : "calls"} today</div></div>
                  <div><div className="tabular text-sm font-semibold">{a.stats.successRate}%</div><div className="text-2xs text-ink-3">success</div></div>
                  <div><div className="tabular text-sm font-semibold">{a.stats.hoursSaved} h</div><div className="text-2xs text-ink-3">saved / wk</div></div>
                </div>
              </Link>
            ))}
          </div>
        </Card>

        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="Needs your attention" action={<span className="text-xs text-ink-3">{attention.length}</span>} bodyClassName="p-0">
            {attention.length === 0 ? (
              <p className="py-8 text-center text-sm text-ink-3">All clear.</p>
            ) : (
              <ul className="divide-y divide-line">
                {attention.map((a) => (
                  <li key={a.key}>
                    <Link href={a.href} className="flex gap-3 px-4 py-3 hover:bg-surface-2">
                      <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md [&_svg]:size-4", a.tone === "danger" ? "bg-danger-bg text-danger" : "bg-warning-bg text-warning")}>{a.icon}</span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{a.title}</div>
                        <div className="line-clamp-2 text-xs text-ink-3">{a.body}</div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Recent activity" bodyClassName="px-4 py-3">
            <ol className="relative">
              {activity.map((a, i) => (
                <li key={a.id} className="relative flex gap-3 pb-3 last:pb-0">
                  {i < activity.length - 1 && <span className="absolute top-7 bottom-0 left-[13px] w-px bg-line" aria-hidden />}
                  <span className="relative flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-ink-2 [&_svg]:size-3.5">{a.icon}</span>
                  <Link href={a.href} className="min-w-0 flex-1 hover:underline">
                    <div className="truncate text-sm">{a.title}</div>
                    <div className="text-xs text-ink-3 capitalize">{a.body} · {formatDateTime(a.at)}</div>
                  </Link>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        {!isLive && <p className="text-center text-2xs text-ink-3">Preview build — sample data, no real calls are placed.</p>}
      </div>
    </div>
  );
}
