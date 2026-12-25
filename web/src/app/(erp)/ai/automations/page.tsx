"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, CalendarClock, CheckCircle2, Pencil, Plus, ShieldCheck, Workflow, Zap } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { EmptyState } from "@/components/erp/form-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { type AiAutomation, useAi } from "@/lib/store/ai";
import { cn, formatDateTime, formatINR0 } from "@/lib/utils";
import { RunNow } from "@/components/ai/live";

type Draft = Omit<AiAutomation, "id" | "runsToday" | "runsWeek" | "successRate" | "lastRunAt">;

const TEMPLATES: { key: string; label: string; draft: Draft }[] = [
  {
    key: "reorder", label: "Low stock → requisition",
    draft: { agentId: "ag_reorder", name: "Raise requisitions below reorder level", trigger: { kind: "schedule", label: "Daily at 07:00" }, conditions: ["Free stock < reorder level", "No open PO covering the shortfall"], steps: ["Compute reorder quantity", "Pick preferred vendor and last rate", "Create purchase requisition"], approval: "above_threshold", threshold: 100000, enabled: true },
  },
  {
    key: "overdue", label: "Overdue → reminder",
    draft: { agentId: "ag_invoice", name: "Overdue invoice reminders", trigger: { kind: "schedule", label: "Daily at 10:00" }, conditions: ["Invoice unpaid past due date"], steps: ["Send WhatsApp reminder with ledger", "After 7 days, add to payment call campaign"], approval: "none", enabled: true },
  },
  {
    key: "quote", label: "Enquiry → quotation",
    draft: { agentId: "ag_quote", name: "Draft quotation for qualified enquiries", trigger: { kind: "event", label: "Enquiry moved to Qualified" }, conditions: ["Quantity and required-by date known"], steps: ["Price from customer price list", "Draft quotation", "Send for approval"], approval: "always", enabled: true },
  },
  {
    key: "slip", label: "Order slip → customer call",
    draft: { agentId: "ag_order", name: "Call customers when an order slips", trigger: { kind: "event", label: "Work order projected past promised date" }, conditions: ["Slip greater than 2 days", "Within calling hours"], steps: ["Call customer with reason and revised date", "Record response on the order"], approval: "none", enabled: true },
  },
  {
    key: "bill", label: "Bill → 3-way match",
    draft: { agentId: "ag_grn", name: "3-way match purchase bills", trigger: { kind: "event", label: "Purchase bill saved as draft" }, conditions: ["Bill linked to PO"], steps: ["Match rate to PO", "Match quantity to GRN", "Post if matched, else ask for approval"], approval: "above_threshold", threshold: 0, enabled: true },
  },
  {
    key: "missed", label: "Missed call → callback",
    draft: { agentId: "ag_enquiry", name: "Missed call → callback", trigger: { kind: "event", label: "Missed call on sales line" }, conditions: ["Not a known spam number"], steps: ["Send WhatsApp: sorry we missed you", "Schedule callback in next free slot"], approval: "none", enabled: true },
  },
];

function approvalLabel(a: Pick<AiAutomation, "approval" | "threshold">) {
  if (a.approval === "none") return "Runs automatically";
  if (a.approval === "always") return "Always needs approval";
  return a.threshold ? `Approval above ${formatINR0(a.threshold)}` : "Approval on any exception";
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", on ? "bg-primary-600" : "bg-line-strong")}
    >
      <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform", on ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

export default function AutomationsPage() {
  const automations = useAi((s) => s.automations);
  const agents = useAi((s) => s.agents);
  const toggle = useAi((s) => s.toggleAutomation);
  const isLive = useAi((s) => s.mode === "api");
  const [editing, setEditing] = React.useState<AiAutomation | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [filter, setFilter] = React.useState<"all" | "on" | "off">("all");

  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const rows = automations.filter((a) => filter === "all" || (filter === "on" ? a.enabled : !a.enabled));
  const byAgent = [...new Set(rows.map((a) => a.agentId))];
  const enabled = automations.filter((a) => a.enabled);

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <Breadcrumbs items={[{ label: "AI Agents", href: "/ai" }, { label: "Automations" }]} />
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-md border border-line-strong p-0.5 text-sm">
            {(["all", "on", "off"] as const).map((k) => (
              <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={cn("h-7 rounded px-3 font-medium", filter === k ? "bg-primary-600 text-white" : "text-ink-2 hover:bg-surface-3")}>
                {k === "all" ? "All" : k === "on" ? "Enabled" : "Off"}
              </button>
            ))}
          </div>
          {!isLive && <Button variant="primary" onClick={() => setCreating(true)}><Plus /> New automation</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 px-4 pt-4 sm:px-6 md:grid-cols-4">
        {[
          { label: "Enabled automations", value: `${enabled.length} / ${automations.length}` },
          { label: "Runs today", value: automations.reduce((a, x) => a + x.runsToday, 0) },
          { label: "Runs this week", value: automations.reduce((a, x) => a + x.runsWeek, 0) },
          { label: "Need approval", value: automations.filter((a) => a.approval !== "none").length, hint: "Human in the loop" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-line bg-surface px-4 py-3 shadow-xs">
            <div className="text-xs text-ink-3">{s.label}</div>
            <div className="tabular mt-0.5 text-xl font-semibold">{s.value}</div>
            {s.hint && <div className="text-2xs text-ink-3">{s.hint}</div>}
          </div>
        ))}
      </div>

      <div className="space-y-6 p-4 sm:p-6">
        {rows.length === 0 && <EmptyState icon={<Workflow />} title="No automations here" body="Create one from a template to let an agent handle routine ERP work." />}
        {byAgent.map((agentId) => (
          <section key={agentId}>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Link href={`/ai/agents/${agentId}`} className="hover:text-primary-700 hover:underline">{agentName(agentId)}</Link>
              <span className="text-xs font-normal text-ink-3">{rows.filter((a) => a.agentId === agentId).length} automation(s)</span>
            </h2>
            <div className="grid gap-3 xl:grid-cols-2">
              {rows.filter((a) => a.agentId === agentId).map((a) => (
                <article key={a.id} className={cn("rounded-xl border border-line bg-surface shadow-xs", !a.enabled && "opacity-70")}>
                  <FlowStrip a={a} />
                  <div className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <h3 className="font-semibold">{a.name}</h3>
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-ink-2">
                          {a.trigger.kind === "schedule" ? <CalendarClock className="size-3.5" /> : <Zap className="size-3.5" />}
                          {a.trigger.label}
                        </div>
                      </div>
                      <Toggle
                        on={a.enabled}
                        label={`Enable ${a.name}`}
                        onChange={() => { toggle(a.id); toast(a.enabled ? `${a.name} turned off` : `${a.name} turned on`); }}
                      />
                    </div>

                    {a.conditions.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {a.conditions.map((c) => <span key={c} className="rounded-full border border-line-strong bg-surface-2 px-2 py-0.5 text-xs text-ink-2">{c}</span>)}
                      </div>
                    )}

                    <ol className="mt-3 space-y-1.5">
                      {a.steps.map((s, i) => (
                        <li key={s} className="flex gap-2 text-sm">
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-50 text-2xs font-semibold text-primary-700">{i + 1}</span>
                          <span className="text-ink-2">{s}</span>
                        </li>
                      ))}
                    </ol>

                    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-xs text-ink-3">
                      <Badge tone={a.approval === "none" ? "success" : "warning"} dot={false}>{approvalLabel(a)}</Badge>
                      <span><b className="tabular text-ink">{a.runsToday}</b> today · <b className="tabular text-ink">{a.runsWeek}</b> this week</span>
                      <span className={cn(a.successRate >= 90 ? "text-success" : a.successRate >= 75 ? "text-warning" : "text-ink-3")}>{a.runsWeek ? `${a.successRate}% success` : "No runs yet"}</span>
                      <span>Last {a.lastRunAt ? formatDateTime(a.lastRunAt) : "never"}{a.nextRunAt && a.enabled ? ` · next ${formatDateTime(a.nextRunAt)}` : ""}</span>
                      <span className="ml-auto" />{isLive && <RunNow automation={a} />}
                      <Button size="sm" variant="ghost" onClick={() => setEditing(a)}><Pencil /> Edit</Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      {editing && <AutomationDialog key={editing.id} existing={editing} onClose={() => setEditing(null)} />}
      {creating && <AutomationDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function FlowStrip({ a }: { a: AiAutomation }) {
  const parts = [
    { k: "When", v: a.trigger.label, icon: a.trigger.kind === "schedule" ? <CalendarClock /> : <Zap /> },
    { k: "If", v: a.conditions.length ? `${a.conditions.length} condition${a.conditions.length > 1 ? "s" : ""}` : "Always", icon: <Workflow /> },
    { k: "Then", v: `${a.steps.length} step${a.steps.length > 1 ? "s" : ""}`, icon: <CheckCircle2 /> },
    { k: "Approval", v: a.approval === "none" ? "Auto" : a.approval === "always" ? "Always" : "Above limit", icon: <ShieldCheck /> },
  ];
  return (
    <div className="flex items-center gap-1 overflow-x-auto rounded-t-xl border-b border-line bg-surface-2 px-3 py-2">
      {parts.map((p, i) => (
        <React.Fragment key={p.k}>
          {i > 0 && <ArrowRight className="size-3.5 shrink-0 text-ink-3" />}
          <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-surface px-2 py-1 text-xs shadow-xs [&_svg]:size-3.5 [&_svg]:text-primary-600">
            {p.icon}
            <span className="font-semibold text-ink-2">{p.k}</span>
            <span className="max-w-[160px] truncate text-ink-3">{p.v}</span>
          </span>
        </React.Fragment>
      ))}
    </div>
  );
}

function AutomationDialog({ existing, onClose }: { existing?: AiAutomation; onClose: () => void }) {
  const agents = useAi((s) => s.agents);
  const update = useAi((s) => s.updateAutomation);
  const add = useAi((s) => s.addAutomation);
  const initial: Draft = existing ?? TEMPLATES[0].draft;
  const [template, setTemplate] = React.useState(existing ? "" : TEMPLATES[0].key);
  const [name, setName] = React.useState(initial.name);
  const [agentId, setAgentId] = React.useState(initial.agentId);
  const [triggerKind, setTriggerKind] = React.useState(initial.trigger.kind);
  const [triggerLabel, setTriggerLabel] = React.useState(initial.trigger.label);
  const [conditions, setConditions] = React.useState(initial.conditions.join("\n"));
  const [steps, setSteps] = React.useState(initial.steps.join("\n"));
  const [approval, setApproval] = React.useState(initial.approval);
  const [threshold, setThreshold] = React.useState(String(initial.threshold ?? ""));
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const applyTemplate = (key: string) => {
    const t = TEMPLATES.find((x) => x.key === key);
    if (!t) return;
    setTemplate(key);
    setName(t.draft.name); setAgentId(t.draft.agentId); setTriggerKind(t.draft.trigger.kind); setTriggerLabel(t.draft.trigger.label);
    setConditions(t.draft.conditions.join("\n")); setSteps(t.draft.steps.join("\n")); setApproval(t.draft.approval); setThreshold(String(t.draft.threshold ?? ""));
  };

  const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

  const save = () => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = "Required";
    if (!triggerLabel.trim()) e.trigger = "Describe when it runs";
    if (!lines(steps).length) e.steps = "Add at least one step";
    if (approval === "above_threshold" && !(Number(threshold) >= 0 && threshold !== "")) e.threshold = "Enter an amount";
    setErrors(e);
    if (Object.keys(e).length) return;
    const draft: Draft = {
      agentId, name: name.trim(), trigger: { kind: triggerKind, label: triggerLabel.trim() }, conditions: lines(conditions), steps: lines(steps),
      approval, threshold: approval === "above_threshold" ? Number(threshold) : undefined, enabled: existing?.enabled ?? true,
    };
    if (existing) {
      update(existing.id, draft);
      toast.success("Automation updated");
    } else {
      add(draft);
      toast.success(`${draft.name} created`, { description: "It is enabled and will run on its next trigger" });
    }
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title={existing ? `Edit ${existing.name}` : "New automation"}
      description="When something happens in the ERP, the agent checks conditions, runs the steps and asks for approval if needed"
      size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{existing ? "Save" : "Create automation"}</Button></>}
    >
      <div className="space-y-4">
        {!existing && (
          <div>
            <div className="mb-1.5 text-sm font-medium text-ink-2">Start from a template</div>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATES.map((t) => (
                <button key={t.key} onClick={() => applyTemplate(t.key)} aria-pressed={template === t.key} className={cn("h-7 rounded-full border px-3 text-xs font-medium", template === t.key ? "border-primary-600 bg-primary-50 text-primary-700" : "border-line-strong text-ink-2 hover:bg-surface-3")}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required layout="vertical" htmlFor="au-n" error={errors.name}><Input id="au-n" value={name} onChange={(x) => setName(x.target.value)} /></Field>
          <Field label="Agent" layout="vertical" htmlFor="au-a">
            <Select id="au-a" value={agentId} onChange={(x) => setAgentId(x.target.value)}>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
          <Field label="Trigger type" layout="vertical" htmlFor="au-tk">
            <Select id="au-tk" value={triggerKind} onChange={(x) => setTriggerKind(x.target.value as AiAutomation["trigger"]["kind"])}>
              <option value="event">When something happens (event)</option>
              <option value="schedule">On a schedule</option>
            </Select>
          </Field>
          <Field label="When" required layout="vertical" htmlFor="au-tl" error={errors.trigger}>
            <Input id="au-tl" value={triggerLabel} placeholder={triggerKind === "schedule" ? "Daily at 07:00" : "Enquiry moved to Qualified"} onChange={(x) => setTriggerLabel(x.target.value)} />
          </Field>
          <Field label="Only if (one condition per line)" layout="vertical" htmlFor="au-c">
            <Textarea id="au-c" rows={4} value={conditions} onChange={(x) => setConditions(x.target.value)} />
          </Field>
          <Field label="Then do (one step per line)" required layout="vertical" htmlFor="au-s" error={errors.steps}>
            <Textarea id="au-s" rows={4} value={steps} onChange={(x) => setSteps(x.target.value)} />
          </Field>
          <Field label="Approval" layout="vertical" htmlFor="au-ap">
            <Select id="au-ap" value={approval} onChange={(x) => setApproval(x.target.value as AiAutomation["approval"])}>
              <option value="none">Run automatically</option>
              <option value="always">Always ask for approval</option>
              <option value="above_threshold">Ask above an amount</option>
            </Select>
          </Field>
          {approval === "above_threshold" && (
            <Field label="Approval above (₹)" layout="vertical" htmlFor="au-th" error={errors.threshold} hint="0 = any exception or mismatch">
              <Input id="au-th" type="number" min={0} value={threshold} onChange={(x) => setThreshold(x.target.value)} />
            </Field>
          )}
        </div>
      </div>
    </Dialog>
  );
}
