"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Boxes, CheckCheck, Factory, Gauge, ShoppingCart, Truck, Wallet } from "lucide-react";
import { Breadcrumbs } from "@/components/erp/control-panel";
import { Card } from "@/components/erp/form-view";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { useAlerts } from "@/lib/alerts";
import { partyById } from "@/lib/data/masters";
import { canDecide, useLiveApprovals } from "@/lib/live-approvals";
import { addDays, greeting } from "@/lib/platform-clock";
import { useApp, useRole } from "@/lib/store/app";
import { balanceDue, useFinance } from "@/lib/store/finance";
import { useInventory } from "@/lib/store/inventory";
import { useMfg } from "@/lib/store/manufacturing";
import { usePurchase } from "@/lib/store/purchase";
import { soTotals, useSales } from "@/lib/store/sales";
import { cn, daysBetween, formatDate, formatDateTime, formatINR, formatLakh, formatNum, TODAY } from "@/lib/utils";
import { useTr } from "@/lib/hindi";

/* The dashboard for a signed-in company: every figure is worked out from its own records. */

type Range = "today" | "yesterday" | "week";
const LABEL: Record<Range, string> = { today: "today", yesterday: "yesterday", week: "in the last 7 days" };
const BUCKETS = ["Not due", "1-30", "31-60", "61-90", "90+"];
/** Records keep local or UTC times; compare on the local calendar day. */
const dayOf = (at: string) => (/Z$/.test(at) ? new Date(at).toLocaleDateString("en-CA") : at.slice(0, 10));

export function LiveDashboard() {
  const role = useRole();
  const lang = useApp((s) => s.lang);
  const has = (m: string) => role.modules.includes(m);
  const [range, setRange] = React.useState<Range>("today");
  const orders = useSales((s) => s.orders);
  const deliveries = useSales((s) => s.deliveries);
  const pos = usePurchase((s) => s.orders);
  const items = useInventory((s) => s.items);
  const wos = useMfg((s) => s.wos);
  const jcs = useMfg((s) => s.jcs);
  const wcs = useMfg((s) => s.wcs);
  const invoices = useFinance((s) => s.invoices);
  const payments = useFinance((s) => s.payments);
  const approvals = useLiveApprovals().filter((r) => canDecide(r, role.key));
  const alerts = useAlerts();

  const from = range === "today" ? TODAY : addDays(TODAY, range === "yesterday" ? -1 : -6);
  const to = range === "yesterday" ? from : TODAY;
  const inside = (at: string) => dayOf(at) >= from && dayOf(at) <= to;

  const moves = wos.flatMap((w) => w.moves.filter((m) => inside(m.at)));
  const good = moves.filter((m) => m.type === "fg_receipt").reduce((a, m) => a + Math.abs(m.qty), 0);
  const reject = moves.filter((m) => m.type === "scrap").reduce((a, m) => a + Math.abs(m.qty), 0);
  const sent = deliveries.filter((d) => d.status === "posted" && inside(d.date));
  const pending = orders.filter((o) => ["confirmed", "partially_delivered", "pending_approval"].includes(o.status));
  const late = pending.filter((o) => daysBetween(TODAY, o.deliveryDate) < 0);
  const byDue = [...pending].sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate)).slice(0, 6);
  const low = items.filter((i) => i.reorderLevel > 0 && i.onHand - i.reserved < i.reorderLevel);
  const cash = payments.filter((p) => p.status === "posted" && inside(p.date));
  const cashIn = cash.filter((p) => p.kind === "receipt").reduce((a, p) => a + p.amount, 0);
  const cashOut = cash.filter((p) => p.kind === "payment").reduce((a, p) => a + p.amount, 0);
  const open = invoices.filter((i) => i.status === "posted" && balanceDue(i) > 0);
  const ageing = BUCKETS.map((b, n) => ({ b, v: open.filter((i) => { const d = daysBetween(i.dueDate, TODAY); return (d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4) === n; }).reduce((a, i) => a + balanceDue(i), 0) }));
  const owed = ageing.reduce((a, b) => a + b.v, 0);
  const activeJobs = jcs.filter((j) => ["running", "paused", "open"].includes(j.status) && wos.some((w) => w.id === j.woId && ["released", "in_progress"].includes(w.status)));
  const machines = wcs.map((w) => {
    const jobs = activeJobs.filter((j) => j.wcId === w.id);
    const running = jobs.find((j) => j.status === "running");
    return { w, running, status: w.status === "down" ? ("down" as const) : running ? ("running" as const) : ("idle" as const), plan: jobs.reduce((a, j) => a + j.qtyPlanned, 0), good: jobs.reduce((a, j) => a + j.good, 0), reject: jobs.reduce((a, j) => a + j.reject, 0) };
  });
  const count = (s: string) => machines.filter((m) => m.status === s).length;
  const recent = [
    ...(has("sales") ? orders.flatMap((o) => o.activities.map((a) => ({ ...a, doc: o.number, href: `/sales/orders/${o.id}` }))) : []),
    ...(has("purchase") ? pos.flatMap((o) => o.activities.map((a) => ({ ...a, doc: o.number, href: `/purchase/orders/${o.id}` }))) : []),
    ...(has("manufacturing") ? wos.flatMap((o) => o.activities.map((a) => ({ ...a, doc: o.number, href: `/manufacturing/work-orders/${o.id}` }))) : []),
    ...(has("finance") ? invoices.flatMap((i) => i.timeline.map((t, n) => ({ id: `${i.id}${n}`, at: t.at, user: "", text: `${t.label}${t.detail ? ` · ${t.detail}` : ""}`, doc: i.number, href: `/finance/invoices/${i.id}` }))) : []),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 8);

  return (
    <div className="flex flex-col">
      <div className="border-b border-line bg-surface px-4 py-2.5 sm:px-6"><Breadcrumbs items={[{ label: "Dashboard" }]} /></div>
      <div className="mx-auto w-full max-w-[1480px] space-y-4 p-3 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{greeting()}, {role.user.split(" ")[0]}</h1>
            <p className="mt-0.5 text-sm text-ink-3">{new Date().toLocaleDateString("en-IN", { weekday: "long" })}, {formatDate(TODAY)}</p>
          </div>
          <div className="flex rounded-md border border-line-strong bg-surface p-0.5 text-xs shadow-xs" role="group" aria-label="Period">
            {(["today", "yesterday", "week"] as const).map((r) => (
              <button key={r} onClick={() => setRange(r)} aria-pressed={range === r} className={cn("h-7 rounded px-2.5 font-medium", range === r ? "bg-primary-600 text-white" : "text-ink-2 hover:bg-surface-3")}>
                {r === "week" ? "Last 7 days" : r === "today" ? "Today" : "Yesterday"}
              </button>
            ))}
          </div>
        </div>

        <section className="grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-surface shadow-xs md:grid-cols-3 xl:auto-cols-fr xl:grid-flow-col xl:grid-cols-none" aria-label="Key figures">
          {has("manufacturing") && <Kpi icon={<Factory />} label={`Produced ${LABEL[range]}`} value={`${formatNum(good)} pcs`} sub={good + reject ? `${((reject / (good + reject)) * 100).toFixed(1)}% rejects` : "No production reported"} href="/manufacturing/job-cards" />}
          {has("sales") && <Kpi icon={<Truck />} label={`Dispatched ${LABEL[range]}`} value={role.seesCost ? formatLakh(sent.reduce((a, d) => a + d.value, 0)) : formatNum(sent.reduce((a, d) => a + d.qty, 0))} sub={`${sent.length} challan${sent.length === 1 ? "" : "s"}`} href="/sales/deliveries" />}
          {has("sales") && <Kpi icon={<ShoppingCart />} label="Pending orders" value={String(pending.length)} sub={<>{role.seesCost && `${formatLakh(pending.reduce((a, o) => a + soTotals(o).total, 0))} · `}<span className={late.length ? "text-danger" : ""}>{late.length} late</span></>} href="/sales/orders" />}
          {has("inventory") && <Kpi icon={<Boxes />} label="Below reorder level" value={`${low.length} items`} sub={`${low.filter((i) => i.onHand - i.reserved < 0).length} short for open orders`} href="/inventory/stock" />}
          {has("finance") && role.seesCost && <Kpi icon={<Wallet />} label={`Cash in / out ${LABEL[range]}`} value={<><span className="text-success">{formatLakh(cashIn)}</span> <span className="text-sm text-ink-3">/</span> <span className="text-base text-danger">{formatLakh(cashOut)}</span></>} sub="Receipts and vendor payments posted" href="/finance/payments" />}
          {role.approves && <Kpi icon={<CheckCheck />} label="Waiting for you" value={`${approvals.length} approval${approvals.length === 1 ? "" : "s"}`} sub={approvals[0] ? `${approvals[0].document} · ${approvals[0].party}` : "Nothing waiting"} href="/approvals" />}
          {has("manufacturing") && <Kpi icon={<Gauge />} label="Machines" value={`${count("running")} running`} sub={`${count("idle")} idle · ${count("down")} down`} href="/manufacturing/work-centres" />}
        </section>

        <div className="grid gap-4 xl:grid-cols-3">
          {has("manufacturing") && (
            <Card className="xl:col-span-2" title="Work centres · open job cards" action={<More href="/manufacturing/job-cards">Job cards</More>} bodyClassName="p-0">
              {machines.length === 0 ? <Empty>No work centres yet.</Empty> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b border-line text-left text-xs text-ink-3">{["Work centre", "Status", "Plan", "Good", "Reject", "Progress"].map((h, i) => <th key={h} className={cn("px-3 py-2 font-medium", i > 1 && i < 5 && "text-right")}>{h}</th>)}</tr></thead>
                    <tbody>{machines.map((m) => {
                      const pct = m.plan ? Math.min(100, Math.round((m.good / m.plan) * 100)) : 0;
                      return (
                        <tr key={m.w.id} className="border-b border-line last:border-0">
                          <td className="px-3 py-2"><div className="font-medium">{(lang === "hi" && m.w.nameHi) || m.w.name}</div>{m.running && <div className="font-mono text-2xs text-ink-3">{m.running.number}</div>}</td>
                          <td className="px-3 py-2"><StatusBadge status={m.status} /></td>
                          <td className="tabular px-3 py-2 text-right">{formatNum(m.plan)}</td><td className="tabular px-3 py-2 text-right font-medium">{formatNum(m.good)}</td><td className="tabular px-3 py-2 text-right">{formatNum(m.reject)}</td>
                          <td className="w-1/4 px-3 py-2"><div className="flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-primary-600" style={{ width: `${pct}%` }} /></div><span className="tabular w-9 text-right text-xs text-ink-3">{pct}%</span></div></td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
          <Card title="Needs attention" bodyClassName="p-2">
            {alerts.length === 0 ? <Empty>Nothing needs attention.</Empty> : (
              <ul className="space-y-1">{alerts.slice(0, 7).map((a) => (
                <li key={a.id}><Link href={a.href} className="flex items-center gap-3 rounded-lg px-2.5 py-2 hover:bg-surface-2">
                  <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", a.tone === "danger" ? "bg-danger-bg text-danger" : "bg-warning-bg text-warning")}><AlertTriangle className="size-4" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{a.title}</span><span className="block truncate text-xs text-ink-3">{a.body}</span></span>
                </Link></li>
              ))}</ul>
            )}
          </Card>
          {has("sales") && (
            <Card title="Orders by due date" action={<More href="/sales/orders">All orders</More>} bodyClassName="p-0">
              {byDue.length === 0 ? <Empty>No pending orders.</Empty> : <ul>{byDue.map((o) => {
                const days = daysBetween(TODAY, o.deliveryDate);
                const qty = o.lines.reduce((a, l) => a + l.qty, 0);
                const pct = qty ? Math.round((o.lines.reduce((a, l) => a + l.delivered, 0) / qty) * 100) : 0;
                return (
                  <li key={o.id}><Link href={`/sales/orders/${o.id}`} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0 hover:bg-surface-2">
                    <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="font-mono text-xs font-medium">{o.number}</span>{days < 0 ? <Badge tone="danger">{-days}d late</Badge> : days <= 7 && <Badge tone="warning">{days === 0 ? "Due today" : `Due in ${days}d`}</Badge>}</span><span className="block truncate text-xs text-ink-3">{partyById(o.customerId).name}</span></span>
                    <span className="tabular text-xs text-ink-3">{pct}% delivered</span>
                  </Link></li>
                );
              })}</ul>}
            </Card>
          )}
          {has("inventory") && (
            <Card title="Low stock" action={<More href="/inventory/stock">Stock overview</More>} bodyClassName="p-0">
              {low.length === 0 ? <Empty>Every item is above its reorder level.</Empty> : <ul>{low.slice(0, 7).map((i) => (
                <li key={i.id}><Link href={`/inventory/items/${i.id}`} className="flex items-center justify-between gap-3 border-b border-line px-4 py-2 last:border-0 hover:bg-surface-2">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{(lang === "hi" && i.nameHi) || i.name}</span><span className="font-mono text-2xs text-ink-3">{i.code}</span></span>
                  <span className="tabular shrink-0 text-right text-sm"><span className={i.onHand - i.reserved < 0 ? "font-medium text-danger" : "font-medium text-warning"}>{formatNum(i.onHand - i.reserved)} {i.uom}</span><span className="block text-2xs text-ink-3">reorder at {formatNum(i.reorderLevel)}</span></span>
                </Link></li>
              ))}</ul>}
            </Card>
          )}
          {has("finance") && role.seesCost && (
            <Card title="Receivables ageing" action={<More href="/finance/ageing">Details</More>}>
              <div className="mb-3"><span className="text-xl font-semibold">{formatLakh(owed)}</span> <span className="text-xs text-ink-3">from {new Set(open.map((i) => i.customerId)).size} customer(s)</span></div>
              <ul className="space-y-2">{ageing.map((a, i) => (
                <li key={a.b} className="flex items-center gap-2 text-xs"><span className="w-20 text-ink-3">{a.b}{i > 0 && " days"}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3"><span className={cn("block h-full", i === 0 ? "bg-primary-600" : i < 3 ? "bg-accent-500" : "bg-danger")} style={{ width: `${owed ? (a.v / owed) * 100 : 0}%` }} /></span><span className="tabular w-24 text-right font-medium">{formatINR(a.v)}</span></li>
              ))}</ul>
            </Card>
          )}
          <Card title="Recent activity" bodyClassName="p-0">
            {recent.length === 0 ? <Empty>No activity yet.</Empty> : <ol>{recent.map((r) => (
              <li key={`${r.doc}${r.id}`}><Link href={r.href} className="block border-b border-line px-4 py-2 text-sm last:border-0 hover:bg-surface-2">
                <span className="font-mono text-xs font-medium text-primary-700">{r.doc}</span> <span className="text-ink-2">{r.text}</span>
                <span className="block text-2xs text-ink-3">{[r.user, formatDateTime(r.at)].filter(Boolean).join(" · ")}</span>
              </Link></li>
            ))}</ol>}
          </Card>
        </div>
      </div>
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="px-4 py-6 text-center text-sm text-ink-3">{children}</p>;
const More = ({ href, children }: { href: string; children: React.ReactNode }) => <Link href={href} className="text-xs font-medium text-primary-700 hover:underline">{children}</Link>;
function Kpi({ icon, label, value, sub, href }: { icon: React.ReactNode; label: string; value: React.ReactNode; sub: React.ReactNode; href: string }) {
  const tr = useTr();
  return (
    <Link href={href} className="group border-r border-b border-line p-4 transition-colors last:border-r-0 hover:bg-surface-2 xl:border-b-0">
      <div className="flex items-center gap-1.5 text-xs font-medium text-ink-3 [&_svg]:size-3.5">{icon}{tr(label)}<ArrowRight className="ml-auto opacity-0 group-hover:opacity-100" /></div>
      <div className="tabular mt-1.5 text-xl font-semibold tracking-tight">{value}</div>
      <div className="mt-0.5 truncate text-xs text-ink-3">{sub}</div>
    </Link>
  );
}
