"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, Languages, Mic, Phone, PhoneIncoming, PhoneOutgoing, Plus, User, Workflow } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { EmptyState } from "@/components/erp/form-view";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { ROLES, useRole } from "@/lib/store/app";
import { type AgentKind, type AiAgent, KIND_LABEL, type Lang, LANG_LABEL, useAi } from "@/lib/store/ai";
import { cn, formatDateTime } from "@/lib/utils";

const STATUS: Record<AiAgent["status"], { tone: Tone; label: string }> = {
  live: { tone: "success", label: "Live" },
  paused: { tone: "warning", label: "Paused" },
  draft: { tone: "neutral", label: "Draft" },
};

type Tab = "all" | "voice" | "automation";

function AgentIcon({ kind, className }: { kind: AgentKind; className?: string }) {
  return (
    <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg text-white [&_svg]:size-5", kind === "automation" ? "bg-[#0f766e]" : "bg-[#4f46e5]", className)}>
      {kind === "voice_inbound" ? <PhoneIncoming /> : kind === "voice_outbound" ? <PhoneOutgoing /> : <Workflow />}
    </span>
  );
}

export default function AgentsPage() {
  const agents = useAi((s) => s.agents);
  const setStatus = useAi((s) => s.setAgentStatus);
  const [tab, setTab] = React.useState<Tab>("all");
  const [open, setOpen] = React.useState(false);

  const rows = agents.filter((a) => tab === "all" || (tab === "automation" ? a.kind === "automation" : a.kind !== "automation"));
  const counts = { all: agents.length, voice: agents.filter((a) => a.kind !== "automation").length, automation: agents.filter((a) => a.kind === "automation").length };

  const toggle = (a: AiAgent) => {
    const next = a.status === "live" ? "paused" : "live";
    setStatus(a.id, next);
    toast.success(next === "live" ? `${a.name} is live` : `${a.name} paused`, {
      description: next === "live" ? (a.kind === "automation" ? "It will run on its next trigger" : "It will answer / place calls within calling hours") : "No new calls or tasks until resumed",
    });
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <Breadcrumbs items={[{ label: "AI Agents", href: "/ai" }, { label: "Agents" }]} />
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-md border border-line-strong p-0.5 text-sm" role="tablist">
            {([["all", "All"], ["voice", "Calling agents"], ["automation", "Automation agents"]] as [Tab, string][]).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("flex h-7 items-center gap-1.5 rounded px-3 font-medium", tab === k ? "bg-primary-600 text-white" : "text-ink-2 hover:bg-surface-3")}>
                {l}<span className={cn("rounded-full px-1.5 text-xs", tab === k ? "bg-white/20" : "bg-surface-3")}>{counts[k]}</span>
              </button>
            ))}
          </div>
          <Button variant="primary" onClick={() => setOpen(true)}><Plus /> New agent</Button>
        </div>
      </div>

      <div className="p-3 sm:p-5">
        {rows.length === 0 ? (
          <EmptyState icon={<Bot />} title="No agents here yet" action={<Button onClick={() => setOpen(true)}>Create an agent</Button>} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {rows.map((a) => (
              <article key={a.id} className="flex flex-col rounded-xl border border-line bg-surface shadow-xs">
                <div className="flex items-start gap-3 p-4">
                  <AgentIcon kind={a.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Link href={`/ai/agents/${a.id}`} className="truncate font-semibold hover:text-primary-700 hover:underline">{a.name}</Link>
                      <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                    </div>
                    <div className="text-xs text-ink-3">{KIND_LABEL[a.kind]}</div>
                    <p className="mt-1.5 line-clamp-2 text-sm text-ink-2">{a.description}</p>
                  </div>
                  <label className="flex cursor-pointer items-center" title={a.status === "live" ? "Pause agent" : "Go live"}>
                    <span className="sr-only">{a.status === "live" ? `Pause ${a.name}` : `Make ${a.name} live`}</span>
                    <input type="checkbox" role="switch" className="peer sr-only" checked={a.status === "live"} onChange={() => toggle(a)} />
                    <span className="relative h-5 w-9 rounded-full bg-line-strong transition-colors peer-checked:bg-success after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-300" />
                  </label>
                </div>

                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-line px-4 py-3 text-xs">
                  {a.voice && <div className="col-span-2 flex items-center gap-1.5 text-ink-2"><Mic className="size-3.5 text-ink-3" />{a.voice}</div>}
                  <div className="col-span-2 flex items-center gap-1.5 text-ink-2"><Languages className="size-3.5 text-ink-3" />{a.languages.map((l) => LANG_LABEL[l]).join(", ")}</div>
                  {a.phoneNumber && <div className="flex items-center gap-1.5 text-ink-2"><Phone className="size-3.5 text-ink-3" />{a.phoneNumber}</div>}
                  <div className="flex items-center gap-1.5 text-ink-2"><User className="size-3.5 text-ink-3" />{a.owner}</div>
                </dl>

                <div className="mt-auto grid grid-cols-4 border-t border-line text-center">
                  {[
                    [a.stats.today, a.kind === "automation" ? "Tasks today" : "Calls today"],
                    [a.stats.week, "This week"],
                    [`${a.stats.successRate}%`, "Success"],
                    [`${a.stats.hoursSaved} h`, "Saved"],
                  ].map(([v, l]) => (
                    <div key={l} className="border-r border-line px-2 py-2.5 last:border-r-0">
                      <div className="tabular text-sm font-semibold">{v}</div>
                      <div className="text-2xs text-ink-3">{l}</div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-ink-3">
                  <span>{a.lastActiveAt ? `Last active ${formatDateTime(a.lastActiveAt)}` : "Never run"}</span>
                  <Link href={`/ai/agents/${a.id}`} className="font-medium text-primary-700 hover:underline">Open →</Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {open && <NewAgentDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

function NewAgentDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const me = useRole().user;
  const isLive = useAi((s) => s.mode === "api");
  const addAgent = useAi((s) => s.addAgent);
  const [name, setName] = React.useState("");
  const [kind, setKind] = React.useState<AgentKind>("voice_outbound");
  const [description, setDescription] = React.useState("");
  const [langs, setLangs] = React.useState<Lang[]>(["en", "hi"]);
  const [owner, setOwner] = React.useState(me);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const create = () => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = "Give the agent a name";
    if (!langs.length) e.langs = "Pick at least one language";
    setErrors(e);
    if (Object.keys(e).length) return;
    const id = addAgent({
      name: name.trim(), kind, status: "draft", description: description.trim() || "New agent",
      voice: kind === "automation" ? undefined : "Priya · warm, Indian English",
      languages: langs, persona: "", greeting: kind === "automation" ? undefined : "", instructions: "", tools: [], guardrails: {},
      escalateTo: owner, owner,
    });
    toast.success(`${name.trim()} created as draft`, { description: "Set it up and test it before going live" });
    onClose();
    router.push(`/ai/agents/${id}`);
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title="New AI agent"
      description="Agents start as drafts. Nothing runs until you make it live."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={create}>Create agent</Button></>}
    >
      <div className="space-y-3">
        <Field label="Name" required layout="vertical" htmlFor="na-n" error={errors.name}>
          <Input id="na-n" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sample follow-up" aria-invalid={!!errors.name} />
        </Field>
        <Field label="Type" layout="vertical" htmlFor="na-k">
          <Select id="na-k" value={kind} onChange={(e) => setKind(e.target.value as AgentKind)}>
            {(Object.keys(KIND_LABEL) as AgentKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </Select>
        </Field>
        <Field label="What should it do?" layout="vertical" htmlFor="na-d">
          <Textarea id="na-d" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="One or two lines describing the job" />
        </Field>
        <Field label="Languages" layout="vertical" error={errors.langs}>
          <div className="flex flex-wrap gap-3">
            {(Object.keys(LANG_LABEL) as Lang[]).map((l) => (
              <label key={l} className="flex items-center gap-1.5 text-sm">
                <Checkbox checked={langs.includes(l)} onChange={() => setLangs((x) => (x.includes(l) ? x.filter((y) => y !== l) : [...x, l]))} />
                {LANG_LABEL[l]}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Owner" layout="vertical" htmlFor="na-o" hint="Gets escalations and approves its tasks">
          <Select id="na-o" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {isLive ? <option>{me}</option> : Object.values(ROLES).map((r) => <option key={r.key} value={r.user}>{r.user} · {r.label}</option>)}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
