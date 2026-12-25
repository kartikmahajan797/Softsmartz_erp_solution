"use client";

import * as React from "react";
import { Phone, PhoneOff, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { Card } from "@/components/erp/form-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { type AiSettings, type Lang, LANG_LABEL, useAi } from "@/lib/store/ai";
import { cn, formatINR0 } from "@/lib/utils";
import { ConnectionsCard } from "@/components/ai/live";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PROVIDERS = [
  { key: "exotel", name: "Exotel", note: "Indian numbers, DLT-ready" },
  { key: "twilio", name: "Twilio", note: "Global voice + WhatsApp" },
  { key: "plivo", name: "Plivo", note: "Low-cost Indian calling" },
  { key: "vapi", name: "Vapi", note: "Managed voice-AI platform" },
];

function Meter({ label, used, total, format }: { label: string; used: number; total: number; format: (n: number) => string }) {
  const pct = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span className="text-ink-2">{label}</span>
        <span className="tabular"><b>{format(used)}</b> <span className="text-ink-3">/ {format(total)}</span></span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-3">
        <div className={cn("h-full rounded-full", pct >= 90 ? "bg-danger" : pct >= 70 ? "bg-warning" : "bg-primary-600")} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-0.5 text-2xs text-ink-3">{pct}% used this month</div>
    </div>
  );
}

function Switch({ id, checked, onChange, label, hint }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 py-2">
      <Checkbox id={id} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5" />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-ink-3">{hint}</span>
      </span>
    </label>
  );
}

export default function AiSettingsPage() {
  const saved = useAi((s) => s.settings);
  const agents = useAi((s) => s.agents);
  const isLive = useAi((s) => s.mode === "api");
  const updateSettings = useAi((s) => s.updateSettings);
  const [f, setF] = React.useState<AiSettings>(saved);
  const voiceAgents = agents.filter((a) => a.kind !== "automation");
  const dirty = JSON.stringify(f) !== JSON.stringify(saved);

  const set = <K extends keyof AiSettings>(k: K, v: AiSettings[K]) => setF((x) => ({ ...x, [k]: v }));
  const setNumber = (i: number, patch: Partial<AiSettings["numbers"][number]>) =>
    set("numbers", f.numbers.map((n, idx) => (idx === i ? { ...n, ...patch } : n)));

  const save = () => {
    if (f.callingWindow.from >= f.callingWindow.to) return toast.error("Calling window must end after it starts");
    if (f.numbers.some((n) => !/^\+?[\d\s-]{8,16}$/.test(n.number))) return toast.error("Check the phone numbers");
    if (!f.callingDays.length) return toast.error("Pick at least one calling day");
    updateSettings(f);
    toast.success("AI settings saved");
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <Breadcrumbs items={[{ label: "AI Agents", href: "/ai" }, { label: "AI settings" }]} />
        <div className="ml-auto flex items-center gap-2">
          {dirty && <span className="text-xs text-warning">Unsaved changes</span>}
          <Button disabled={!dirty} onClick={() => setF(saved)}>Discard</Button>
          <Button variant="primary" disabled={!dirty} onClick={save}><Save /> Save</Button>
        </div>
      </div>

      <div className="grid gap-4 p-4 sm:p-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Card
            title="Phone numbers"
            action={<Button size="sm" onClick={() => set("numbers", [...f.numbers, { number: "", label: "New line", agentId: voiceAgents[0]?.id ?? "", direction: "outbound" }])}><Plus /> Add number</Button>}
            bodyClassName="p-0"
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="bg-surface-2 text-xs text-ink-3">
                    {["Number", "Label", "Answered / used by", "Direction", ""].map((h) => <th key={h} className="h-9 px-3 text-left font-semibold">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {f.numbers.map((n, i) => (
                    <tr key={i} className="border-t border-line">
                      <td className="px-3 py-2"><Input value={n.number} aria-label="Phone number" placeholder="+91 20 xxxx xxxx" onChange={(e) => setNumber(i, { number: e.target.value })} className="font-mono" /></td>
                      <td className="px-3 py-2"><Input value={n.label} aria-label="Label" onChange={(e) => setNumber(i, { label: e.target.value })} /></td>
                      <td className="px-3 py-2">
                        <Select value={n.agentId} aria-label="Agent" onChange={(e) => setNumber(i, { agentId: e.target.value })}>
                          {voiceAgents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </Select>
                      </td>
                      <td className="px-3 py-2">
                        <Select value={n.direction} aria-label="Direction" onChange={(e) => setNumber(i, { direction: e.target.value as "inbound" | "outbound" })}>
                          <option value="inbound">Inbound</option>
                          <option value="outbound">Outbound caller ID</option>
                        </Select>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button size="icon-sm" variant="ghost" aria-label="Remove number" onClick={() => set("numbers", f.numbers.filter((_, idx) => idx !== i))}><Trash2 /></Button>
                      </td>
                    </tr>
                  ))}
                  {f.numbers.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-ink-3">No numbers yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Calling rules">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Outbound calls from" layout="vertical" htmlFor="cw-f" hint="Customers are only called inside this window">
                <Input id="cw-f" type="time" value={f.callingWindow.from} onChange={(e) => set("callingWindow", { ...f.callingWindow, from: e.target.value })} />
              </Field>
              <Field label="Until" layout="vertical" htmlFor="cw-t">
                <Input id="cw-t" type="time" value={f.callingWindow.to} onChange={(e) => set("callingWindow", { ...f.callingWindow, to: e.target.value })} />
              </Field>
              <div className="sm:col-span-2">
                <div className="mb-1.5 text-sm font-medium text-ink-2">Calling days</div>
                <div className="flex flex-wrap gap-1.5">
                  {DAYS.map((d) => {
                    const on = f.callingDays.includes(d);
                    return (
                      <button key={d} aria-pressed={on} onClick={() => set("callingDays", on ? f.callingDays.filter((x) => x !== d) : DAYS.filter((x) => x === d || f.callingDays.includes(x)))} className={cn("h-8 w-12 rounded-md border text-sm font-medium", on ? "border-primary-600 bg-primary-50 text-primary-700" : "border-line-strong text-ink-3 hover:bg-surface-3")}>
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
              <Field label="Max calls at the same time" layout="vertical" htmlFor="mc">
                <Input id="mc" type="number" min={1} max={50} value={f.maxConcurrentCalls} onChange={(e) => set("maxConcurrentCalls", Math.max(1, Number(e.target.value) || 1))} />
              </Field>
              <Field label="Default language" layout="vertical" htmlFor="dl" hint="Agents switch language when the caller does">
                <Select id="dl" value={f.defaultLanguage} onChange={(e) => set("defaultLanguage", e.target.value as Lang)}>
                  {(Object.keys(LANG_LABEL) as Lang[]).map((l) => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}
                </Select>
              </Field>
            </div>
          </Card>

          {isLive && <p className="rounded-lg bg-warning-bg px-4 py-3 text-sm text-warning">The do-not-call registry is not checked for you. Call only your own customers and vendors about existing business, and check TRAI rules before any promotional calling.</p>}
          <Card title="Compliance & privacy">
            <div className="divide-y divide-line">
              {!isLive && <Switch id="dnd" checked={f.respectDnd} onChange={(v) => set("respectDnd", v)} label="Respect DND / NCPR registry" hint="Skip numbers registered on the National Customer Preference Register for anything other than transactional calls (TRAI TCCCPR)." />}
              <Switch id="ann" checked={f.announceAi} onChange={(v) => set("announceAi", v)} label="Announce “this is an AI assistant”" hint="The agent says it is an automated assistant at the start of every call." />
              {!isLive && <Switch id="rec" checked={f.recordCalls} onChange={(v) => set("recordCalls", v)} label="Record calls" hint="Callers hear a recording notice. Recordings power transcripts and summaries." />}
              <Switch id="mask" checked={f.maskPhoneNumbers} onChange={(v) => set("maskPhoneNumbers", v)} label="Mask phone numbers for non-admins" hint="Show only the last 4 digits in call logs (DPDP Act data minimisation)." />
            </div>
            <Field label="Keep recordings & transcripts for (days)" layout="vertical" htmlFor="ret" className="mt-3 max-w-xs" hint="Deleted automatically after this period">
              <Input id="ret" type="number" min={7} max={730} value={f.retentionDays} onChange={(e) => set("retentionDays", Number(e.target.value) || 0)} />
            </Field>
          </Card>

          <Card title="Escalation & approvals">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Escalate to (name)" layout="vertical" htmlFor="en">
                <Input id="en" value={f.escalationName} onChange={(e) => set("escalationName", e.target.value)} />
              </Field>
              <Field label="Escalation phone" layout="vertical" htmlFor="ep" hint="Calls are warm-transferred here when an agent can't help">
                <Input id="ep" value={f.escalationPhone} onChange={(e) => set("escalationPhone", e.target.value)} />
              </Field>
              <Field label="Human approval above (₹)" layout="vertical" htmlFor="ha" hint="Any document an agent creates above this amount waits in Task approvals">
                <Input id="ha" type="number" min={0} value={f.humanApprovalAbove} onChange={(e) => set("humanApprovalAbove", Number(e.target.value) || 0)} />
              </Field>
              <div className="self-end">
                {!isLive && <Switch id="wa" checked={f.whatsappFallback} onChange={(v) => set("whatsappFallback", v)} label="WhatsApp fallback" hint="If a call isn't answered, send the same message on WhatsApp." />}
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          {isLive ? <ConnectionsCard /> : <Card title="Phone provider" action={<Badge tone="warning">Not connected</Badge>}>
            <div className="flex items-start gap-2 rounded-lg bg-warning-bg p-3 text-sm">
              <PhoneOff className="mt-0.5 size-4 shrink-0 text-warning" />
              <span className="text-ink">Agents run in preview mode. Real calls start once a telephony provider is connected.</span>
            </div>
            <ul className="mt-3 space-y-2">
              {PROVIDERS.map((p) => (
                <li key={p.key} className="flex items-center gap-3 rounded-lg border border-dashed border-line-strong px-3 py-2 opacity-70">
                  <Phone className="size-4 text-ink-3" />
                  <div className="flex-1 leading-tight">
                    <div className="text-sm font-medium">{p.name}</div>
                    <div className="text-xs text-ink-3">{p.note}</div>
                  </div>
                  <Button size="sm" onClick={() => toast(`${p.name} connection is coming soon`, { description: "Your account manager will set it up with you" })}>Connect</Button>
                </li>
              ))}
            </ul>
          </Card>}

          <Card title="Usage & budget">
            <div className="space-y-4">
              <Meter label="Call minutes" used={f.minutesUsed} total={f.monthlyMinutes} format={(n) => n.toLocaleString("en-IN")} />
              {!isLive && <Meter label="Spend" used={f.spent} total={f.monthlyBudget} format={formatINR0} />}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Monthly minutes" layout="vertical" htmlFor="mm">
                  <Input id="mm" type="number" min={0} value={f.monthlyMinutes} onChange={(e) => set("monthlyMinutes", Number(e.target.value) || 0)} />
                </Field>
                {!isLive && <Field label="Monthly budget (₹)" layout="vertical" htmlFor="mb">
                  <Input id="mb" type="number" min={0} value={f.monthlyBudget} onChange={(e) => set("monthlyBudget", Number(e.target.value) || 0)} />
                </Field>}
              </div>
              <p className="text-xs text-ink-3">{isLive ? "Outbound calls stop when the monthly minutes are used up. Inbound calls keep being answered. Call charges are billed by your phone provider." : "Outbound campaigns pause automatically when the budget is reached. Inbound calls keep being answered."}</p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
