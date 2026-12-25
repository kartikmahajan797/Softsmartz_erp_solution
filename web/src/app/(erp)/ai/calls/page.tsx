"use client";

import * as React from "react";
import { PhoneIncoming, PhoneOutgoing } from "lucide-react";
import type { Column } from "@/components/erp/data-table";
import { type ListFilter, ListPage } from "@/components/erp/list-page";
import { CALL_STATUS, CallStatusBadge, OUTCOME_TONE, SENTIMENT } from "@/components/ai/call-ui";
import { Badge } from "@/components/ui/badge";
import { type AiCall, aiNow, type CallOutcome, type CallStatus, fmtDuration, LANG_LABEL, OUTCOME_LABEL, type Sentiment, useAi } from "@/lib/store/ai";
import { cn, formatDateTime } from "@/lib/utils";

export default function AiCallsPage() {
  const calls = useAi((s) => s.calls);
  const agents = useAi((s) => s.agents);
  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;

  const today = calls.filter((c) => c.startedAt.slice(0, 10) === aiNow().slice(0, 10));
  const answered = today.filter((c) => ["completed", "transferred", "live"].includes(c.status));
  const timed = today.filter((c) => c.durationSec > 0);
  const avg = timed.length ? Math.round(timed.reduce((a, c) => a + c.durationSec, 0) / timed.length) : 0;

  const columns: Column<AiCall>[] = [
    { key: "time", header: "Time", value: (c) => c.startedAt, cell: (c) => <span className="whitespace-nowrap text-ink-2">{formatDateTime(c.startedAt)}</span> },
    {
      key: "dir", header: "", width: "36px", sortable: false,
      cell: (c) => (c.direction === "inbound"
        ? <PhoneIncoming className="size-4 text-info" aria-label="Inbound" />
        : <PhoneOutgoing className="size-4 text-progress" aria-label="Outbound" />),
    },
    {
      key: "caller", header: "Caller", value: (c) => c.name,
      cell: (c) => (
        <div className="leading-tight">
          <div className="font-medium">{c.name}</div>
          <div className="text-xs text-ink-3">{c.company ?? c.phone}</div>
        </div>
      ),
    },
    { key: "agent", header: "Agent", value: (c) => agentName(c.agentId), cell: (c) => <span className="text-ink-2">{agentName(c.agentId)}</span> },
    { key: "duration", header: "Duration", align: "right", value: (c) => c.durationSec, cell: (c) => <span className="tabular">{c.status === "live" ? "On call" : fmtDuration(c.durationSec)}</span> },
    { key: "status", header: "Status", value: (c) => c.status, cell: (c) => <CallStatusBadge status={c.status} /> },
    { key: "outcome", header: "Outcome", value: (c) => OUTCOME_LABEL[c.outcome], cell: (c) => (c.status === "live" ? <span className="text-ink-3">—</span> : <Badge tone={OUTCOME_TONE[c.outcome]} dot={false}>{OUTCOME_LABEL[c.outcome]}</Badge>) },
    {
      key: "sentiment", header: "Sentiment", value: (c) => c.sentiment,
      cell: (c) => <span className="flex items-center gap-1.5 text-xs text-ink-2"><span className={cn("size-2 rounded-full", SENTIMENT[c.sentiment].dot)} />{SENTIMENT[c.sentiment].label}</span>,
    },
    { key: "lang", header: "Language", value: (c) => LANG_LABEL[c.language], cell: (c) => <span className="text-ink-2">{LANG_LABEL[c.language]}</span> },
    { key: "cost", header: "Cost", align: "right", value: (c) => c.costInr, cell: (c) => <span className="tabular">₹{c.costInr}</span>, total: (rows) => `₹${rows.reduce((a, r) => a + r.costInr, 0)}` },
  ];

  const filters: ListFilter<AiCall>[] = [
    { key: "in", label: "Inbound", group: "dir", test: (c) => c.direction === "inbound" },
    { key: "out", label: "Outbound", group: "dir", test: (c) => c.direction === "outbound" },
    ...(Object.keys(CALL_STATUS) as CallStatus[]).map((s) => ({ key: `st_${s}`, label: CALL_STATUS[s].label, group: "status", test: (c: AiCall) => c.status === s })),
    ...(Object.keys(OUTCOME_LABEL) as CallOutcome[]).map((o) => ({ key: `oc_${o}`, label: OUTCOME_LABEL[o], group: "outcome", test: (c: AiCall) => c.outcome === o })),
    ...(Object.keys(SENTIMENT) as Sentiment[]).map((s) => ({ key: `se_${s}`, label: `${SENTIMENT[s].label} sentiment`, group: "sentiment", test: (c: AiCall) => c.sentiment === s })),
    ...agents.filter((a) => a.kind !== "automation").map((a) => ({ key: `ag_${a.id}`, label: a.name, group: "agent", test: (c: AiCall) => c.agentId === a.id })),
  ];

  return (
    <ListPage
      title="Call log"
      subtitle="Every call handled by your AI voice agents, with transcript, summary and the ERP actions taken"
      crumbs={[{ label: "AI Agents", href: "/ai" }, { label: "Call log" }]}
      rows={calls}
      columns={columns}
      search={(c) => `${c.name} ${c.company ?? ""} ${c.phone} ${c.summary} ${agentName(c.agentId)}`}
      filters={filters}
      groups={[
        { key: "agent", label: "Agent", by: (c) => agentName(c.agentId) },
        { key: "outcome", label: "Outcome", by: (c) => OUTCOME_LABEL[c.outcome] },
        { key: "direction", label: "Direction", by: (c) => (c.direction === "inbound" ? "Inbound" : "Outbound") },
      ]}
      stats={[
        { label: "Calls today", value: today.length, hint: `${today.filter((c) => c.direction === "inbound").length} in · ${today.filter((c) => c.direction === "outbound").length} out` },
        { label: "Answered", value: `${today.length ? Math.round((answered.length / today.length) * 100) : 0}%`, hint: `${answered.length} of ${today.length}`, tone: "success" },
        { label: "Avg duration", value: fmtDuration(avg), hint: "Connected calls" },
        { label: "Enquiries captured", value: calls.filter((c) => c.outcome === "lead").length, hint: "From inbound calls", tone: "info", filter: "oc_lead" },
        { label: "Escalations", value: calls.filter((c) => c.outcome === "escalated").length, hint: "Handed to staff", tone: "warning", filter: "oc_escalated" },
      ]}
      href={(c) => `/ai/calls/${c.id}`}
      placeholder="Search caller, company, number, summary…"
    />
  );
}
