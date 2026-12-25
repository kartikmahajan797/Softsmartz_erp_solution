"use client";

import * as React from "react";
import Link from "next/link";
import { Bot, Check, ExternalLink, Inbox, RotateCcw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { EmptyState } from "@/components/erp/form-view";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { ROLES, useApp } from "@/lib/store/app";
import { type AiTask, aiNow, type TaskStatus, useAi } from "@/lib/store/ai";
import { cn, formatDateTime, formatINR } from "@/lib/utils";

const KIND_LABEL: Record<AiTask["kind"], string> = {
  quotation: "Quotation",
  purchase_requisition: "Purchase requisition",
  reminder: "Reminder",
  order_update: "Order update",
  bill_match: "Bill match",
  schedule: "Schedule",
  dispatch: "Dispatch",
  callback: "Callback",
};

const STATUS: Record<TaskStatus, { label: string; tone: Tone }> = {
  pending_approval: { label: "Needs approval", tone: "warning" },
  running: { label: "Running", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  done: { label: "Done", tone: "success" },
  rejected: { label: "Rejected", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

type Tab = "pending" | "running" | "history";
const inTab = (t: AiTask, tab: Tab) =>
  tab === "pending" ? t.status === "pending_approval" : tab === "running" ? t.status === "running" : ["done", "approved", "rejected", "failed"].includes(t.status);

function age(iso: string) {
  const h = Math.max(0, Math.round((Date.parse(aiNow()) - Date.parse(iso)) / 36e5));
  return h < 1 ? "just now" : h < 24 ? `${h} h` : `${Math.round(h / 24)} d`;
}

export default function AiTasksPage() {
  const tasks = useAi((s) => s.tasks);
  const agents = useAi((s) => s.agents);
  const decide = useAi((s) => s.decideTask);
  const retry = useAi((s) => s.retryTask);
  const user = ROLES[useApp((s) => s.role)].user;
  const [tab, setTab] = React.useState<Tab>("pending");
  const [agent, setAgent] = React.useState("all");
  const [sel, setSel] = React.useState<string | null>(null);
  const [comment, setComment] = React.useState("");

  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const list = tasks.filter((t) => inTab(t, tab) && (agent === "all" || t.agentId === agent)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const current = list.find((t) => t.id === sel) ?? list[0] ?? null;
  const counts: Record<Tab, number> = { pending: tasks.filter((t) => inTab(t, "pending")).length, running: tasks.filter((t) => inTab(t, "running")).length, history: tasks.filter((t) => inTab(t, "history")).length };
  const agentsWithTasks = agents.filter((a) => tasks.some((t) => t.agentId === a.id && inTab(t, tab)));

  const act = async (approve: boolean) => {
    if (!current) return;
    if (!approve && !comment.trim()) {
      toast.error("Add a reason so the agent can learn from it");
      return;
    }
    try {
      await decide(current.id, approve, user, comment.trim());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the decision");
      return;
    }
    toast.success(approve ? `Approved: ${current.title}` : `Rejected: ${current.title}`, {
      description: approve ? `${agentName(current.agentId)} will carry out the next step` : "The agent will not take this action",
    });
    setComment("");
    setSel(list.find((t) => t.id !== current.id)?.id ?? null);
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <Breadcrumbs items={[{ label: "AI Agents", href: "/ai" }, { label: "Task approvals" }]} />
        <div className="ml-auto flex rounded-md border border-line-strong p-0.5 text-sm" role="tablist">
          {([["pending", "Needs approval"], ["running", "Running"], ["history", "History"]] as [Tab, string][]).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setSel(null); setAgent("all"); }} className={cn("flex h-7 items-center gap-1.5 rounded px-3 font-medium", tab === k ? "bg-primary-600 text-white" : "text-ink-2 hover:bg-surface-3")}>
              {label}
              <span className={cn("rounded-full px-1.5 text-xs", tab === k ? "bg-white/20" : "bg-surface-3")}>{counts[k]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-line bg-surface px-4 py-2 sm:px-6">
        {[{ id: "all", name: "All agents" }, ...agentsWithTasks].map((a) => {
          const n = tasks.filter((t) => inTab(t, tab) && (a.id === "all" || t.agentId === a.id)).length;
          return (
            <button key={a.id} onClick={() => { setAgent(a.id); setSel(null); }} aria-pressed={agent === a.id} className={cn("h-7 rounded-full border px-3 text-xs font-medium", agent === a.id ? "border-primary-600 bg-primary-50 text-primary-700" : "border-line-strong text-ink-2 hover:bg-surface-3")}>
              {a.name} <span className="text-ink-3">{n}</span>
            </button>
          );
        })}
      </div>

      {list.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title={tab === "pending" ? "Nothing waiting for you" : tab === "running" ? "No tasks running" : "No history yet"}
          body="When an agent wants to create a document or take an action above its limits, it shows up here for a decision."
        />
      ) : (
        <div className="grid flex-1 lg:grid-cols-[minmax(340px,440px)_1fr]">
          <ul className="border-r border-line bg-surface" aria-label="Agent tasks">
            {list.map((t) => (
              <li key={t.id}>
                <button onClick={() => { setSel(t.id); setComment(""); }} className={cn("flex w-full flex-col gap-1 border-b border-line px-4 py-3 text-left hover:bg-surface-2", current?.id === t.id && "bg-primary-50/70 shadow-[inset_3px_0_0_var(--primary-600)]")}>
                  <span className="flex items-center gap-2">
                    <Badge tone="brand" dot={false}>{KIND_LABEL[t.kind]}</Badge>
                    {tab !== "pending" && <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>}
                    <span className="ml-auto text-2xs text-ink-3">{age(t.createdAt)}</span>
                  </span>
                  <span className="text-sm font-medium leading-snug">{t.title}</span>
                  <span className="flex items-center justify-between gap-2 text-xs text-ink-3">
                    <span className="flex items-center gap-1"><Bot className="size-3.5" /> {agentName(t.agentId)}</span>
                    {t.amount !== undefined && <span className="tabular font-semibold text-ink">{formatINR(t.amount)}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {current && (
            <div className="bg-surface-2 p-4 sm:p-6">
              <div className="mx-auto max-w-3xl space-y-4">
                <div className="rounded-xl border border-line bg-surface p-5 shadow-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="brand" dot={false}>{KIND_LABEL[current.kind]}</Badge>
                    <Badge tone={STATUS[current.status].tone}>{STATUS[current.status].label}</Badge>
                    <span className="ml-auto text-xs text-ink-3">{formatDateTime(current.createdAt)}</span>
                  </div>
                  <h1 className="mt-2 text-lg font-semibold">{current.title}</h1>
                  <p className="mt-1 text-sm text-ink-2">{current.detail}</p>

                  <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs text-ink-3">Agent</dt>
                      <dd className="mt-0.5 font-medium"><Link href={`/ai/agents/${current.agentId}`} className="hover:text-primary-700 hover:underline">{agentName(current.agentId)}</Link></dd>
                    </div>
                    {current.docRef && (
                      <div>
                        <dt className="text-xs text-ink-3">Document</dt>
                        <dd className="mt-0.5 font-mono text-[13px]">
                          {current.href ? <Link href={current.href} className="inline-flex items-center gap-1 text-primary-700 hover:underline">{current.docRef} <ExternalLink className="size-3" /></Link> : current.docRef}
                        </dd>
                      </div>
                    )}
                    {current.amount !== undefined && (
                      <div>
                        <dt className="text-xs text-ink-3">Amount</dt>
                        <dd className="tabular mt-0.5 text-base font-semibold">{formatINR(current.amount)}</dd>
                      </div>
                    )}
                  </dl>

                  <div className="mt-4">
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="text-ink-3">AI confidence</span>
                      <span className="tabular font-semibold">{current.confidence}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-3">
                      <div className={cn("h-full rounded-full", current.confidence >= 85 ? "bg-success" : current.confidence >= 65 ? "bg-warning" : "bg-danger")} style={{ width: `${current.confidence}%` }} />
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-surface p-5 shadow-xs">
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4 text-primary-600" /> Why the agent suggests this</h2>
                  <ul className="mt-2 space-y-1.5">
                    {current.reasoning.map((r) => (
                      <li key={r} className="flex gap-2 text-sm text-ink-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary-600" />{r}</li>
                    ))}
                  </ul>
                </div>

                {current.status === "pending_approval" && (
                  <div className="rounded-xl border border-line bg-surface p-5 shadow-xs">
                    <label htmlFor="tk-c" className="text-sm font-medium text-ink-2">Comment <span className="font-normal text-ink-3">(required to reject)</span></label>
                    <Textarea id="tk-c" rows={3} className="mt-1.5" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Use ₹215 instead — customer is on a 2-year contract" />
                    <div className="mt-3 flex justify-end gap-2">
                      <Button variant="danger" onClick={() => void act(false)}><X /> Reject</Button>
                      <Button variant="primary" onClick={() => void act(true)}><Check /> Approve</Button>
                    </div>
                  </div>
                )}

                {current.status === "failed" && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-danger/25 bg-danger-bg p-4">
                    <span className="text-sm text-ink">This task failed. Fix the cause above, then retry.</span>
                    <Button onClick={() => { retry(current.id); toast.success("Retrying", { description: "The agent will try again now" }); }}><RotateCcw /> Retry</Button>
                  </div>
                )}

                {current.decidedBy && (
                  <p className="text-xs text-ink-3">
                    {STATUS[current.status].label} by {current.decidedBy}{current.decidedAt ? ` · ${formatDateTime(current.decidedAt)}` : ""}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
