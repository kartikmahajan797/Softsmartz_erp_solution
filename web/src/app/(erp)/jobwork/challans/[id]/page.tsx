"use client";

import Link from "next/link";
import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, FileCheck2, MessageCircle, PackageOpen, Plus, Printer, Send, Timer, Trash2, Truck } from "lucide-react";
import { toast } from "sonner";
import { Banner, Card, Chatter, FieldGrid, FormPage, Notebook, Sheet, SheetTitle, StatusBar } from "@/components/erp/form-view";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, ReadValue, Select } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { DueChip, MsmeBadge, WarehouseChip, useItemName } from "@/components/inventory/shared";
import { itemById, company, defaultWarehouse, partyById } from "@/lib/data/masters";
import { useRole } from "@/lib/store/app";
import { freeQty, useInventory } from "@/lib/store/inventory";
import { ALERT_DAYS, type Challan, type ChallanLine, challanState, dueDate, pendingQty, useJobwork } from "@/lib/store/jobwork";
import { usePurchase } from "@/lib/store/purchase";
import { cn, formatDate, formatDateTime, formatINR, formatNum, TODAY } from "@/lib/utils";
import { PrintJobworkChallan } from "@/components/documents/print-document";

const STEPS = [
  { key: "draft", label: "Draft" },
  { key: "issued", label: "Issued" },
  { key: "partially_returned", label: "Partly returned" },
  { key: "closed", label: "Closed" },
];

/** Virtual warehouse per job-worker (arch §12.2: stock at job-worker stays on our books). */
/** Where processed goods come back to. */
/** Where goods come from / return to: finished goods to the dispatch store, everything else to shop-floor WIP. */
const homeWh = (type: string) => defaultWarehouse(type === "fg" ? "dispatch" : "production");

type Draft = Omit<Challan, "id" | "number" | "activities" | "receipts">;

const blank = (): Draft => ({
  jobWorkerId: "",
  process: "",
  goodsClass: "input",
  date: TODAY,
  status: "draft",
  vehicle: "",
  lines: [{ id: "l1", itemId: "", qty: 0, uom: "nos", valuePerUnit: 0, returned: 0, loss: 0, scrapReturned: 0 }],
});

export default function ChallanPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const role = useRole();
  const name = useItemName();
  const c = useJobwork((s) => s.challans.find((x) => x.id === id));
  const items = useInventory((s) => s.items);
  const lots = useInventory((s) => s.lots);
  const vendors = usePurchase((s) => s.vendors);
  const postMovement = useInventory((s) => s.postMovement);
  const { addChallan, updateChallan, issue, receive, log } = useJobwork.getState();
  const [draftEdit, setDraftEdit] = React.useState<Draft | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [receiveOpen, setReceiveOpen] = React.useState(false);
  const [printing, setPrinting] = React.useState(false);
  const [ewayNumberEdit, setEwayNumberEdit] = React.useState<string | null>(null);
  const [ewayValidTillEdit, setEwayValidTillEdit] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const d = draftEdit ?? (c ? { ...c } : blank());
  const setD = (next: React.SetStateAction<Draft>) => setDraftEdit((current) =>
    typeof next === "function" ? next(current ?? (c ? { ...c } : blank())) : next);
  const ewayNumber = ewayNumberEdit ?? c?.ewayBill?.number ?? "";
  const ewayValidTill = ewayValidTillEdit ?? c?.ewayBill?.validTill?.slice(0, 16) ?? "";

  if (!isNew && !c) return <div className="p-10 text-center text-sm text-ink-3">Challan not found. <Link href="/jobwork/challans" className="text-primary-700 underline">Back</Link></div>;

  const editable = isNew || c!.status === "draft";
  const jw = d.jobWorkerId ? partyById(d.jobWorkerId) : undefined;
  const jobWorkers = vendors.filter((p) => p.type.includes("job_worker"));
  const inter = !!jw && jw.stateCode !== company.stateCode;
  const it = (iid: string) => items.find((i) => i.id === iid) ?? itemById(iid);
  const st = c ? challanState(c) : null;
  const due = dueDate(d);
  const setLine = (lid: string, patch: Partial<ChallanLine>) => setD((x) => ({ ...x, lines: x.lines.map((l) => (l.id === lid ? { ...l, ...patch } : l)) }));
  const available = (iid: string) => freeQty(lots, iid, homeWh(it(iid).type));
  const totalValue = d.lines.reduce((a, l) => a + l.qty * l.valuePerUnit, 0);

  const validate = (forIssue: boolean) => {
    const e: Record<string, string> = {};
    if (!d.jobWorkerId) e.jw = "Select a job-worker";
    if (!d.process.trim()) e.process = "Describe the process";
    if (!d.lines.some((l) => l.itemId || l.description?.trim())) e.lines = "Add at least one line";
    const issueQtyByItem = new Map<string, number>();
    d.lines.forEach((l) => {
      if (!l.itemId && !l.description?.trim()) return;
      if (!(l.qty > 0)) e[`qty-${l.id}`] = "> 0";
      else if (forIssue && d.goodsClass === "input" && l.itemId) issueQtyByItem.set(l.itemId, (issueQtyByItem.get(l.itemId) ?? 0) + l.qty);
    });
    issueQtyByItem.forEach((qty, itemId) => {
      if (qty > available(itemId)) {
        d.lines.filter((line) => line.itemId === itemId).forEach((line) => {
          e[`qty-${line.id}`] = `Only ${formatNum(available(itemId))} available in total`;
        });
      }
    });
    if (forIssue && inter) {
      if (!d.vehicle.trim()) e.vehicle = "Vehicle number is needed for the e-way bill";
      if (!/^\d{12}$/.test(ewayNumber.replace(/\s/g, ""))) e.eway = "Enter the 12-digit number from the e-way bill portal or GSP";
      if (!ewayValidTill || !Number.isFinite(new Date(ewayValidTill).getTime()) || new Date(ewayValidTill).getTime() <= Date.now()) {
        e.ewayValidTill = "Enter a future validity time";
      }
    }
    setErrors(e);
    if (Object.keys(e).length) toast.error("Please fix the highlighted fields");
    return !Object.keys(e).length;
  };

  const save = async (forIssue = false): Promise<Challan | null> => {
    if (!validate(forIssue)) return null;
    const clean = {
      ...d,
      lines: d.lines.filter((l) => l.itemId || l.description?.trim()).map((l) => ({
        ...l,
        uom: l.description ? l.uom : it(l.itemId).uom,
      })),
    };
    try {
      if (isNew) {
        const created = await addChallan(clean, role.user);
        if (!forIssue) {
          toast.success(`${created.number} saved as draft`);
          router.replace(`/jobwork/challans/${created.id}`);
        }
        return created;
      }
      const updated = await updateChallan(c!.id, clean);
      if (!forIssue) toast.success("Changes saved");
      return updated;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save challan");
      return null;
    }
  };

  const doIssue = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const saved = await save(true);
      if (!saved) return;
      const reference = inter
        ? { number: ewayNumber.replace(/\s/g, ""), validTill: new Date(ewayValidTill).toISOString() }
        : undefined;
      await issue(saved.id, role.user, reference);
      if (useJobwork.getState().mode === "demo") {
        const jwWh = useInventory.getState().jobWorkerWarehouse(saved.jobWorkerId);
        saved.lines.forEach((line) => {
          if (line.description) return;
          const src = homeWh(it(line.itemId).type);
          let remaining = line.qty;
          const sourceLots = useInventory.getState().lots
            .filter((lot) => lot.itemId === line.itemId && lot.warehouseId === src && lot.qty > 0)
            .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn));
          for (const lot of sourceLots) {
            if (remaining <= 1e-9) break;
            const take = Math.min(remaining, lot.qty);
            remaining -= take;
            postMovement({ itemId: line.itemId, warehouseId: src, batch: lot.batch, type: "jw_out", qty: -take, unitCost: lot.unitCost, doc: saved.number, by: role.user });
            postMovement({ itemId: line.itemId, warehouseId: jwWh, batch: lot.batch, type: "jw_out", qty: take, unitCost: lot.unitCost, doc: saved.number, by: role.user });
          }
        });
      }
      toast.success(`${saved.number} issued`, {
        description: inter ? "Stock posted to the job-worker warehouse · external e-way bill reference recorded" : "Stock posted to the job-worker warehouse",
      });
      if (isNew) router.replace(`/jobwork/challans/${saved.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not issue challan");
    } finally {
      setBusy(false);
    }
  };

  const actions = editable ? (
    <>
      <Button variant="primary" disabled={busy} onClick={() => void doIssue()}><Send /> Issue challan</Button>
      <Button disabled={busy} onClick={() => void save()}>Save draft</Button>
      {isNew && <Button variant="ghost" onClick={() => router.push("/jobwork/challans")}>Discard</Button>}
    </>
  ) : (
    <>
      {c!.status !== "closed" && <Button variant="primary" onClick={() => setReceiveOpen(true)}><PackageOpen /> Receive processed goods</Button>}
      <Button onClick={() => setPrinting(true)}><Printer /> Print challan</Button>
      <Button variant="ghost" onClick={() => toast.info("WhatsApp delivery is not connected yet")}><MessageCircle /> WhatsApp</Button>
    </>
  );

  return (<>
    {printing && c && <PrintJobworkChallan challan={c} onClose={() => setPrinting(false)} />}
    <FormPage
      crumbs={[{ label: "Job-work", href: "/jobwork/challans" }, { label: "Challans", href: "/jobwork/challans" }, { label: isNew ? "New" : c!.number }]}
      actions={actions}
      status={!isNew ? <StatusBar steps={STEPS} current={c!.status} /> : null}
      banner={
        st && c!.status !== "closed" && c!.status !== "draft" && st.pending > 0 && st.days <= ALERT_DAYS ? (
          <Banner tone={st.days < 0 ? "danger" : "warning"} icon={<Timer />}>
            {st.days < 0
              ? `${formatNum(st.pending)} ${c!.lines[0].uom} not returned within the ${c!.goodsClass === "capital" ? "3-year" : "1-year"} limit — treated as a supply by you; GST is payable [verify with CA].`
              : `${formatNum(st.pending)} ${c!.lines[0].uom} must come back by ${formatDate(dueDate(c!))} (${st.days} days) — the ${c!.goodsClass === "capital" ? "3-year" : "1-year"} limit for ${c!.goodsClass === "capital" ? "capital goods" : "inputs"} (FR-JW-04).`}
          </Banner>
        ) : undefined
      }
      chatter={!isNew ? <Chatter activities={c!.activities} onLog={(t) => { void log(c!.id, role.user, t).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not save note")); }} /> : undefined}
    >
      <Sheet>
        <SheetTitle
          label="Job-work delivery challan"
          title={isNew ? "New" : c!.number}
          badge={!isNew && <StatusBadge status={st?.overdue ? "overdue" : c!.status} />}
          subtitle={!isNew && c!.status !== "draft" ? `Sent ${formatDate(c!.date)}` : undefined}
        />

        <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
          <FieldGrid cols={1}>
            <Field label="Job-worker" required error={errors.jw} htmlFor="jw">
              {editable ? (
                <Select id="jw" aria-invalid={!!errors.jw} value={d.jobWorkerId} onChange={(e) => setD((x) => ({ ...x, jobWorkerId: e.target.value }))}>
                  <option value="">Select job-worker…</option>
                  {jobWorkers.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.state}</option>)}
                </Select>
              ) : (
                <ReadValue><span className="flex items-center gap-2 font-medium">{jw?.name}{jw?.msme && <MsmeBadge />}</span></ReadValue>
              )}
            </Field>
            <Field label="GSTIN / state">
              <ReadValue>{jw ? <><span className="font-mono">{jw.gstin}</span> · {jw.state} {inter && <Badge tone="info" dot={false} className="ml-1">Inter-state</Badge>}</> : "—"}</ReadValue>
            </Field>
            <Field label="Process" required error={errors.process} htmlFor="process">
              {editable ? <Input id="process" aria-invalid={!!errors.process} value={d.process} onChange={(e) => setD((x) => ({ ...x, process: e.target.value }))} placeholder="e.g. Zinc plating, induction hardening" /> : <ReadValue>{c!.process}</ReadValue>}
            </Field>
            <Field label="Goods class" htmlFor="gc" hint={d.goodsClass === "capital" ? "Capital goods (dies, jigs, moulds) must return within 3 years" : "Inputs must return within 1 year"}>
              {editable ? (
                <Select
                  id="gc"
                  value={d.goodsClass}
                  onChange={(e) => setD((x) => ({
                    ...x,
                    goodsClass: e.target.value as Challan["goodsClass"],
                    lines: x.lines.map((line) => ({
                      ...line,
                      itemId: "",
                      description: e.target.value === "capital" ? line.description ?? "" : undefined,
                    })),
                  }))}
                >
                  <option value="input">Inputs (1-year limit)</option>
                  <option value="capital">Capital goods (3-year limit)</option>
                </Select>
              ) : (
                <ReadValue>{c!.goodsClass === "capital" ? "Capital goods" : "Inputs"}</ReadValue>
              )}
            </Field>
            <Field label="Vehicle number" error={errors.vehicle} htmlFor="veh">
              {editable ? <Input id="veh" aria-invalid={!!errors.vehicle} value={d.vehicle} onChange={(e) => setD((x) => ({ ...x, vehicle: e.target.value.toUpperCase() }))} placeholder="MH14 KL 3390" /> : <ReadValue mono>{c!.vehicle || "—"}</ReadValue>}
            </Field>
          </FieldGrid>

          <div className="space-y-3">
            <Card title={<span className="flex items-center gap-2"><Truck className="size-4 text-primary-600" /> e-Way bill</span>} bodyClassName="p-3 text-sm">
              {c?.ewayBill ? (
                <dl className="space-y-1.5">
                  <div className="flex justify-between"><dt className="text-ink-3">EWB no.</dt><dd className="font-mono font-medium">{c.ewayBill.number}</dd></div>
                  <div className="flex justify-between"><dt className="text-ink-3">Reference recorded</dt><dd>{formatDateTime(c.ewayBill.generatedAt)}</dd></div>
                  <div className="flex justify-between"><dt className="text-ink-3">Valid till</dt><dd>{formatDateTime(c.ewayBill.validTill)}</dd></div>
                  <div className="pt-1"><Badge tone="success">External reference recorded</Badge></div>
                </dl>
              ) : inter && editable ? (
                <div className="space-y-2">
                  <p className="text-warning">Inter-state movement requires an e-way bill. Generate it in the government portal or your GSP, then enter its reference here.</p>
                  <Field label="E-way bill number" required error={errors.eway} htmlFor="eway">
                    <Input id="eway" value={ewayNumber} aria-invalid={!!errors.eway} onChange={(e) => setEwayNumberEdit(e.target.value)} placeholder="12-digit portal reference" />
                  </Field>
                  <Field label="Valid till" required error={errors.ewayValidTill} htmlFor="eway-valid">
                    <Input id="eway-valid" type="datetime-local" value={ewayValidTill} aria-invalid={!!errors.ewayValidTill} onChange={(e) => setEwayValidTillEdit(e.target.value)} />
                  </Field>
                </div>
              ) : inter ? (
                <p className="text-warning">Required inter-state e-way bill reference is not recorded.</p>
              ) : jw ? (
                <p className="text-ink-3">Not required for this intra-state movement below the value threshold.</p>
              ) : (
                <p className="text-ink-3">Select a job-worker to check e-way bill rules.</p>
              )}
            </Card>
            <Card title={<span className="flex items-center gap-2"><Timer className="size-4 text-primary-600" /> Return time limit</span>} bodyClassName="p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-ink-3">{d.goodsClass === "capital" ? "3 years" : "1 year"} from dispatch</span>
                {st && c!.status !== "draft" && st.pending > 0 ? <DueChip days={st.days} alertDays={ALERT_DAYS} /> : null}
              </div>
              <div className="mt-1 font-medium">{c && c.status !== "draft" ? formatDate(due) : "Starts on issue"}</div>
              <p className="mt-1 text-xs text-ink-3">Alert {ALERT_DAYS} days before by WhatsApp and in-app.</p>
            </Card>
          </div>
        </div>

        <Notebook
          tabs={[
            {
              key: "goods",
              label: "Goods sent",
              count: d.lines.filter((l) => l.itemId).length,
              content: (
                <div>
                  {errors.lines && <p className="mb-2 text-xs text-danger">{errors.lines}</p>}
                  <div className="overflow-x-auto rounded-lg border border-line">
                    <table className="w-full min-w-[760px] text-sm">
                      <thead className="bg-surface-2 text-xs text-ink-2">
                        <tr className="border-b border-line">
                          <th className="px-3 py-2 text-left font-semibold">Item</th>
                          <th className="w-24 px-2 py-2 text-right font-semibold">Sent</th>
                          {role.seesCost && <th className="w-28 px-2 py-2 text-right font-semibold">Value</th>}
                          <th className="w-20 px-2 py-2 text-right font-semibold">Returned</th>
                          <th className="w-20 px-2 py-2 text-right font-semibold">Process loss</th>
                          <th className="w-20 px-2 py-2 text-right font-semibold">Scrap back</th>
                          <th className="w-20 px-3 py-2 text-right font-semibold">Pending</th>
                          {editable && <th className="w-10" />}
                        </tr>
                      </thead>
                      <tbody>
                        {d.lines.map((l) => {
                          const item = l.itemId ? it(l.itemId) : undefined;
                          return (
                            <tr key={l.id} className="border-b border-line last:border-0">
                              <td className="px-3 py-1.5">
                                {editable ? (
                                  d.goodsClass === "capital" ? (
                                    <Input
                                      aria-label="Capital goods description"
                                      value={l.description ?? ""}
                                      onChange={(e) => setLine(l.id, { description: e.target.value, itemId: "" })}
                                      placeholder="Describe the die, jig, mould or tool"
                                    />
                                  ) : (
                                    <>
                                      <Select aria-label="Item" value={l.itemId} onChange={(e) => { const ni = it(e.target.value); setLine(l.id, { itemId: e.target.value, description: undefined, valuePerUnit: ni?.avgCost || ni?.standardCost || 0, uom: ni?.uom ?? "nos" }); }}>
                                        <option value="">Select item…</option>
                                        {items.filter((i) => ["raw", "wip", "fg"].includes(i.type)).map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}
                                      </Select>
                                      {l.itemId && <p className="mt-0.5 text-2xs text-ink-3">Available in <WarehouseChip id={homeWh(it(l.itemId).type)} />: {formatNum(available(l.itemId))} {item?.uom}</p>}
                                    </>
                                  )
                                ) : (
                                  <div>
                                    <div className="font-medium">{l.description ?? name(l.itemId)}</div>
                                    <div className="font-mono text-2xs text-ink-3">{l.description ? "Capital goods" : `${item?.code} · HSN ${item?.hsn}`}</div>
                                  </div>
                                )}
                              </td>
                              <td className="px-2 py-1.5 text-right">
                                {editable ? (
                                  <>
                                    <Input type="number" min={0} aria-label="Quantity sent" aria-invalid={!!errors[`qty-${l.id}`]} className="text-right" value={l.qty || ""} onChange={(e) => setLine(l.id, { qty: Number(e.target.value) })} />
                                    {errors[`qty-${l.id}`] && <p className="mt-0.5 text-2xs text-danger">{errors[`qty-${l.id}`]}</p>}
                                  </>
                                ) : <span className="tabular font-medium">{formatNum(l.qty)} <span className="text-xs font-normal text-ink-3">{l.uom}</span></span>}
                              </td>
                              {role.seesCost && (
                                <td className="tabular px-2 py-1.5 text-right text-ink-2">
                                  {editable && l.description ? (
                                    <Input
                                      type="number"
                                      min={0}
                                      aria-label="Unit value"
                                      className="text-right"
                                      value={l.valuePerUnit || ""}
                                      onChange={(e) => setLine(l.id, { valuePerUnit: Number(e.target.value) })}
                                    />
                                  ) : formatINR(l.qty * l.valuePerUnit)}
                                </td>
                              )}
                              <td className="tabular px-2 py-1.5 text-right">{formatNum(l.returned)}</td>
                              <td className={cn("tabular px-2 py-1.5 text-right", l.loss > 0 && "text-warning")}>{formatNum(l.loss)}</td>
                              <td className="tabular px-2 py-1.5 text-right text-ink-2">{formatNum(l.scrapReturned)}</td>
                              <td className="tabular px-3 py-1.5 text-right font-semibold">{formatNum(pendingQty(l))}</td>
                              {editable && (
                                <td className="pr-2">
                                  <Button variant="ghost" size="icon-sm" aria-label="Remove line" onClick={() => setD((x) => ({ ...x, lines: x.lines.length > 1 ? x.lines.filter((y) => y.id !== l.id) : x.lines }))}><Trash2 /></Button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {editable && (
                    <Button variant="link" className="mt-2" onClick={() => setD((x) => ({ ...x, lines: [...x.lines, { id: `l${Date.now()}`, itemId: "", qty: 0, uom: "nos", valuePerUnit: 0, returned: 0, loss: 0, scrapReturned: 0 }] }))}>
                      <Plus /> Add a line
                    </Button>
                  )}
                  {role.seesCost && <p className="mt-3 text-right text-sm">Challan value <span className="ml-2 font-semibold">{formatINR(totalValue)}</span></p>}
                </div>
              ),
            },
            ...(!isNew
              ? [
                  {
                    key: "receipts",
                    label: "Receipts",
                    count: c!.receipts.length,
                    content: c!.receipts.length ? (
                      <div className="overflow-x-auto rounded-lg border border-line">
                        <table className="w-full min-w-[620px] text-sm">
                          <thead className="bg-surface-2 text-xs text-ink-2">
                            <tr className="border-b border-line">
                              <th className="px-3 py-2 text-left font-semibold">Receipt</th>
                              <th className="px-3 py-2 text-left font-semibold">Date</th>
                              <th className="px-3 py-2 text-right font-semibold">Returned</th>
                              <th className="px-3 py-2 text-right font-semibold">Loss</th>
                              <th className="px-3 py-2 text-right font-semibold">Scrap back</th>
                              {role.seesCost && <th className="px-3 py-2 text-right font-semibold">Charges</th>}
                              <th className="px-3 py-2 text-left font-semibold">Supplier bill no.</th>
                            </tr>
                          </thead>
                          <tbody>
                            {c!.receipts.map((r) => (
                              <tr key={r.id} className="border-b border-line last:border-0">
                                <td className="px-3 py-2 font-mono text-xs font-medium">{r.number}</td>
                                <td className="px-3 py-2">{formatDate(r.date)}</td>
                                <td className="tabular px-3 py-2 text-right">{formatNum(r.lines.reduce((a, l) => a + l.returned, 0))}</td>
                                <td className="tabular px-3 py-2 text-right">{formatNum(r.lines.reduce((a, l) => a + l.loss, 0))}</td>
                                <td className="tabular px-3 py-2 text-right">{formatNum(r.lines.reduce((a, l) => a + l.scrap, 0))}</td>
                                {role.seesCost && <td className="tabular px-3 py-2 text-right">{formatINR(r.charges)}</td>}
                                <td className="px-3 py-2 font-mono text-xs">{r.billNumber || "Not entered"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="py-8 text-center text-sm text-ink-3">Nothing received back yet.</p>
                    ),
                  },
                  {
                    key: "itc04",
                    label: "ITC-04 data",
                    content: (
                      <div className="rounded-lg border border-line p-4 text-sm">
                        <div className="mb-2 flex items-center gap-2 font-medium"><FileCheck2 className="size-4 text-primary-600" /> How this challan appears in ITC-04</div>
                        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                          <div className="flex justify-between"><dt className="text-ink-3">Job-worker GSTIN</dt><dd className="font-mono">{jw?.gstin}</dd></div>
                          <div className="flex justify-between"><dt className="text-ink-3">Challan no. / date</dt><dd>{c!.number} · {formatDate(c!.date)}</dd></div>
                          <div className="flex justify-between"><dt className="text-ink-3">Goods sent</dt><dd className="tabular">{formatNum(c!.lines.reduce((a, l) => a + l.qty, 0))}</dd></div>
                          <div className="flex justify-between"><dt className="text-ink-3">Received back</dt><dd className="tabular">{formatNum(c!.lines.reduce((a, l) => a + l.returned, 0))}</dd></div>
                          <div className="flex justify-between"><dt className="text-ink-3">Losses / wastage</dt><dd className="tabular">{formatNum(c!.lines.reduce((a, l) => a + l.loss, 0))}</dd></div>
                          <div className="flex justify-between"><dt className="text-ink-3">Pending with job-worker</dt><dd className="tabular font-semibold">{formatNum(st!.pending)}</dd></div>
                        </dl>
                        <Link href="/jobwork/itc04" className="mt-3 inline-block text-xs font-medium text-primary-700 hover:underline">Open ITC-04 report</Link>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Sheet>

      {c && receiveOpen && (
        <ReceiveDialog
          open
          onOpenChange={setReceiveOpen}
          challan={c}
          onSave={(lines, charges, billNumber) => {
            void (async () => {
              try {
                const r = await receive(c.id, { lines, charges, billNumber, by: role.user }, role.user);
                if (useJobwork.getState().mode === "demo") {
                  const jwWh = useInventory.getState().jobWorkerWarehouse(c.jobWorkerId);
                  const scrapWh = useInventory.getState().warehouses.find((warehouse) => warehouse.type === "scrap")?.id;
                  lines.forEach((receiptLine) => {
                    const line = c.lines.find((entry) => entry.id === receiptLine.lineId)!;
                    if (line.description) return;
                    let remaining = receiptLine.returned + receiptLine.loss + receiptLine.scrap;
                    let returnRemaining = receiptLine.returned;
                    let scrapRemaining = receiptLine.scrap;
                    const jwLots = useInventory.getState().lots
                      .filter((lot) => lot.itemId === line.itemId && lot.warehouseId === jwWh && lot.qty > 0)
                      .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn));
                    for (const lot of jwLots) {
                      if (remaining <= 1e-9) break;
                      const take = Math.min(remaining, lot.qty);
                      remaining -= take;
                      postMovement({ itemId: line.itemId, warehouseId: jwWh, batch: lot.batch, type: "jw_in", qty: -take, unitCost: lot.unitCost, doc: r.number, by: role.user });
                      const returned = Math.min(take, returnRemaining);
                      if (returned) {
                        postMovement({ itemId: line.itemId, warehouseId: line.sourceWarehouseId ?? homeWh(it(line.itemId).type), batch: lot.batch, type: "jw_in", qty: returned, unitCost: lot.unitCost, doc: r.number, by: role.user });
                        returnRemaining -= returned;
                      }
                      const scrap = Math.min(take - returned, scrapRemaining);
                      if (scrap && scrapWh) {
                        postMovement({ itemId: line.itemId, warehouseId: scrapWh, batch: lot.batch, type: "scrap", qty: scrap, unitCost: lot.unitCost, doc: r.number, by: role.user });
                        scrapRemaining -= scrap;
                      }
                    }
                  });
                }
                setReceiveOpen(false);
                toast.success(`${r.number} posted`, {
                  description: `Stock return recorded${role.seesCost ? ` · charges ${formatINR(charges)}` : ""}${r.billNumber ? ` · supplier invoice ${r.billNumber}` : ""}. Record the supplier bill separately in Purchase.`,
                });
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Could not post receipt");
              }
            })();
          }}
        />
      )}
    </FormPage>
  </>);
}

function ReceiveDialog({
  open,
  onOpenChange,
  challan,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  challan: Challan;
  onSave: (lines: { lineId: string; returned: number; loss: number; scrap: number }[], charges: number, billNumber: string) => void;
}) {
  const role = useRole();
  const name = useItemName();
  const [rows, setRows] = React.useState<Record<string, { returned: number; loss: number; scrap: number }>>(
    () => Object.fromEntries(challan.lines.map((l) => [l.id, { returned: pendingQty(l), loss: 0, scrap: 0 }])),
  );
  const [charges, setCharges] = React.useState(0);
  const [billNumber, setBillNumber] = React.useState("");
  const [err, setErr] = React.useState("");

  const submit = () => {
    for (const l of challan.lines) {
      const r = rows[l.id];
      if (!r) continue;
      if (r.returned < 0 || r.loss < 0 || r.scrap < 0) return setErr("Quantities cannot be negative");
      if (r.returned + r.loss + r.scrap > pendingQty(l)) return setErr(`Returned + loss + scrap for ${l.description ?? name(l.itemId)} exceeds pending ${formatNum(pendingQty(l))}`);
    }
    if (!Object.values(rows).some((r) => r.returned + r.loss + r.scrap > 0)) return setErr("Enter a returned, loss or scrap quantity on at least one line");
    if (charges < 0) return setErr("Charges cannot be negative");
    onSave(Object.entries(rows).map(([lineId, r]) => ({ lineId, ...r })), charges, billNumber);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`Receive against ${challan.number}`}
      description="Records returned goods, process loss and the job-worker's charges. Enter the supplier invoice reference if available; create the supplier bill separately in Purchase."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" onClick={submit}><PackageOpen /> Post receipt</Button>
        </>
      }
    >
      <table className="w-full text-sm">
        <thead className="text-xs text-ink-3">
          <tr className="border-b border-line">
            <th className="py-2 text-left font-medium">Item</th>
            <th className="py-2 text-right font-medium">Pending</th>
            <th className="w-24 py-2 pl-2 text-right font-medium">Returned</th>
            <th className="w-24 py-2 pl-2 text-right font-medium">Process loss</th>
            <th className="w-24 py-2 pl-2 text-right font-medium">Scrap back</th>
          </tr>
        </thead>
        <tbody>
          {challan.lines.map((l) => (
            <tr key={l.id} className="border-b border-line">
              <td className="py-2 font-medium">{l.description ?? name(l.itemId)}</td>
              <td className="tabular py-2 text-right">{formatNum(pendingQty(l))}</td>
              {(["returned", "loss", "scrap"] as const).map((k) => (
                <td key={k} className="py-2 pl-2">
                  <Input
                    type="number"
                    min={0}
                    aria-label={`${k} quantity`}
                    className="text-right"
                    value={rows[l.id]?.[k] ?? 0}
                    onChange={(e) => setRows((r) => ({ ...r, [l.id]: { ...r[l.id], [k]: Number(e.target.value) } }))}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Job-work charges (₹, before GST)" layout="vertical" htmlFor="charges" hint={role.seesCost ? "Added to the processed item's cost" : undefined}>
          <Input id="charges" type="number" min={0} className="text-right" value={charges || ""} onChange={(e) => setCharges(Number(e.target.value))} />
        </Field>
        <Field label="Supplier invoice number" layout="vertical" htmlFor="supplier-bill">
          <Input id="supplier-bill" value={billNumber} onChange={(e) => setBillNumber(e.target.value)} placeholder="Optional external reference" />
        </Field>
        <div className="flex items-end text-xs text-ink-3">
          <AlertTriangle className="mr-1.5 size-3.5 shrink-0" /> Process loss within norms is not a supply; abnormal loss may attract GST [verify with CA].
        </div>
      </div>
      {err && <p className="mt-3 rounded-md bg-danger-bg px-3 py-2 text-sm text-danger">{err}</p>}
    </Dialog>
  );
}
