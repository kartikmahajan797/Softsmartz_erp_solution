"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Cpu, Plug, RefreshCw, Rows3, XCircle } from "lucide-react";
import { toast } from "sonner";
import { PlatformPage } from "@/components/platform/platform-shell";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type ServiceHealth, usePlatform } from "@/lib/store/platform";
import { cn, formatDateTime } from "@/lib/utils";

const TONE: Record<ServiceHealth["status"], { tone: Tone; label: string; dot: string }> = {
  operational: { tone: "success", label: "Operational", dot: "bg-success" },
  degraded: { tone: "warning", label: "Degraded", dot: "bg-warning" },
  down: { tone: "danger", label: "Down", dot: "bg-danger" },
};

const KINDS: { key: ServiceHealth["kind"]; label: string; icon: React.ReactNode }[] = [
  { key: "integration", label: "Integrations", icon: <Plug /> },
  { key: "queue", label: "Queues & workers", icon: <Rows3 /> },
  { key: "infra", label: "Infrastructure", icon: <Cpu /> },
];

const TENANT_HEALTH: Record<"healthy" | "at_risk" | "critical", { tone: Tone; label: string }> = {
  healthy: { tone: "success", label: "Healthy" },
  at_risk: { tone: "warning", label: "At risk" },
  critical: { tone: "danger", label: "Critical" },
};

export default function HealthPage() {
  const health = usePlatform((s) => s.health);
  const tenants = usePlatform((s) => s.tenants);
  const load = usePlatform((s) => s.load);
  const [checkedAt, setCheckedAt] = React.useState(() => new Date().toISOString());
  const [busy, setBusy] = React.useState(false);

  const worst: ServiceHealth["status"] = health.some((h) => h.status === "down") ? "down" : health.some((h) => h.status === "degraded") ? "degraded" : "operational";
  const affected = health.filter((h) => h.status !== "operational");

  return (
    <PlatformPage
      title="System health"
      subtitle="Integrations, background queues and infrastructure across all tenants"
      crumbs={[{ label: "Platform", href: "/platform" }, { label: "System health" }]}
      actions={
        <Button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await load();
              setCheckedAt(new Date().toISOString());
              toast.success("Health checks re-run", { description: `${usePlatform.getState().health.length} services probed` });
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Health check failed");
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw /> Re-run checks
        </Button>
      }
    >
      <div
        className={cn(
          "mb-4 flex flex-wrap items-center gap-3 rounded-xl border px-5 py-4",
          worst === "operational" ? "border-success/25 bg-success-bg" : worst === "degraded" ? "border-warning/25 bg-warning-bg" : "border-danger/25 bg-danger-bg",
        )}
        role="status"
      >
        {worst === "operational" ? <CheckCircle2 className="size-6 text-success" /> : worst === "degraded" ? <AlertTriangle className="size-6 text-warning" /> : <XCircle className="size-6 text-danger" />}
        <div className="flex-1">
          <div className="font-semibold">
            {worst === "operational" ? "All systems operational" : worst === "degraded" ? `Partial degradation · ${affected.length} service${affected.length > 1 ? "s" : ""}` : "Major outage"}
          </div>
          <div className="text-sm text-ink-2">
            {affected.length ? affected.map((a) => `${a.name}: ${a.detail}`).join(" · ") : "No customer-facing impact."}
          </div>
        </div>
        <span className="text-xs text-ink-3">Checked {formatDateTime(checkedAt)}</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {KINDS.map((k) => (
          <section key={k.key} className="rounded-xl border border-line bg-surface shadow-xs">
            <header className="flex items-center gap-2 border-b border-line px-4 py-3 text-sm font-semibold [&_svg]:size-4 [&_svg]:text-ink-3">
              {k.icon}
              {k.label}
            </header>
            <ul className="divide-y divide-line">
              {health.filter((h) => h.kind === k.key).map((h) => (
                <li key={h.key} className="flex items-start gap-3 px-4 py-3">
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONE[h.status].dot, h.status !== "operational" && "animate-pulse")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{h.name}</span>
                      <Badge tone={TONE[h.status].tone} dot={false}>{TONE[h.status].label}</Badge>
                    </div>
                    <div className="tabular mt-0.5 text-xs text-ink-2">{h.metric}</div>
                    {h.detail && <div className="mt-0.5 text-xs text-ink-3">{h.detail}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <section className="mt-4 overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
        <header className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Tenant health</h2>
          <p className="mt-0.5 text-xs text-ink-3">Every provisioned tenant, from the platform database</p>
        </header>
        {tenants.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-ink-3">No tenants provisioned yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="bg-surface-2 text-xs text-ink-3">
                  <th className="h-9 px-4 text-left font-semibold">Tenant</th>
                  <th className="h-9 px-3 text-left font-semibold">Status</th>
                  <th className="h-9 px-3 text-left font-semibold">Health</th>
                  <th className="h-9 px-4 text-left font-semibold">Last active</th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((t) => (
                  <tr key={t.id} className="border-t border-line">
                    <td className="px-4 py-2.5"><Link href={`/platform/tenants/${t.id}`} className="font-medium hover:text-primary-700 hover:underline">{t.shortName}</Link></td>
                    <td className="px-3 py-2.5 capitalize text-ink-2">{t.status.replace("_", " ")}</td>
                    <td className="px-3 py-2.5"><Badge tone={TENANT_HEALTH[t.health].tone} dot={false}>{TENANT_HEALTH[t.health].label}</Badge></td>
                    <td className="px-4 py-2.5 text-ink-2">{t.lastActive ? formatDateTime(t.lastActive) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PlatformPage>
  );
}
