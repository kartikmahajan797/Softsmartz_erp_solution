"use client";

import { Badge, type Tone } from "@/components/ui/badge";
import type { CallOutcome, CallStatus, Sentiment } from "@/lib/store/ai";
import { cn } from "@/lib/utils";

export const CALL_STATUS: Record<CallStatus, { tone: Tone; label: string }> = {
  completed: { tone: "success", label: "Completed" },
  live: { tone: "danger", label: "Live" },
  missed: { tone: "warning", label: "Missed" },
  voicemail: { tone: "neutral", label: "Voicemail" },
  transferred: { tone: "progress", label: "Transferred" },
  failed: { tone: "danger", label: "Failed" },
};

export const OUTCOME_TONE: Record<CallOutcome, Tone> = {
  lead: "brand",
  promise_to_pay: "success",
  info_given: "info",
  escalated: "warning",
  no_answer: "neutral",
  complaint: "danger",
  callback: "progress",
  date_confirmed: "success",
};

export const SENTIMENT: Record<Sentiment, { dot: string; label: string }> = {
  positive: { dot: "bg-success", label: "Positive" },
  neutral: { dot: "bg-ink-3", label: "Neutral" },
  negative: { dot: "bg-danger", label: "Negative" },
};

export function CallStatusBadge({ status }: { status: CallStatus }) {
  const s = CALL_STATUS[status];
  return <Badge tone={s.tone} className={cn(status === "live" && "animate-pulse")}>{s.label}</Badge>;
}
