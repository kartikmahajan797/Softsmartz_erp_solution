"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CalendarCheck, CalendarDays, Clock, FileText, KeyRound, Lock, Pencil, QrCode, UserX, Wrench } from "lucide-react";
import { toast } from "sonner";
import { Chatter, EmptyState, FieldGrid, FormPage, Notebook, Sheet, SmartButton, SmartButtons } from "@/components/erp/form-view";
import { AttBadge, Avatar, TypeBadge } from "@/components/hr/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, ReadValue, Select } from "@/components/ui/form";
import { Dialog, Tip } from "@/components/ui/overlay";
import { workCentres } from "@/lib/data/masters";
import { useRole } from "@/lib/store/app";
import { useMfg } from "@/lib/store/manufacturing";
import { attendanceFor, hrToday, isActive, LEAVE_TYPES, type Employee, type LeaveType, maskAccount, maskPan, monthSummary, SKILL_LEVEL, useHr } from "@/lib/store/hr";
import { cn, daysBetween, formatDate, formatINR, formatNum } from "@/lib/utils";

const PAY_BASIS = { monthly: "Monthly salary", daily: "Daily wage", piece_rate: "Piece rate" } as const;

export default function EmployeePage() {
  const { id } = useParams<{ id: string }>();
  const role = useRole();
  const mfgMode = useMfg((s) => s.mode);
  const tenantWorkCentres = useMfg((s) => s.wcs);
  const e = useHr((s) => s.employees.find((x) => x.id === id));
  const overrides = useHr((s) => s.overrides);
  const leaveUsed = useHr((s) => s.leaveUsed);
  const leave = useHr((s) => s.leave);
  const logNote = useHr((s) => s.logNote);
  const update = useHr((s) => s.updateEmployee);
  const [rate, setRate] = React.useState<string | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const todayDate = hrToday();
  const currentMonthLabel = new Date(`${todayDate.slice(0, 7)}-01T00:00:00Z`).toLocaleString("en-IN", { month: "short", timeZone: "UTC" });
  const availableWorkCentres = mfgMode === "api" ? tenantWorkCentres : workCentres;

  if (!e) {
    return (
      <div className="p-6">
        <EmptyState icon={<UserX />} title="Employee not found" body="The record may have been removed." action={<Link href="/hr/employees" className="text-sm text-primary-700 hover:underline">Back to employees</Link>} />
      </div>
    );
  }

  const canEditSkills = role.key === "owner" || role.key === "production";
  const canSeeHrPay = role.key === "owner" || role.key === "accountant";
  const sum = monthSummary(e, todayDate.slice(0, 7), overrides);
  const pendingLeave = leave.filter((l) => l.empId === e.id && l.status === "pending").length;
  const elBal = LEAVE_TYPES.EL.quota - (leaveUsed[e.id]?.EL ?? 0);
  const tenureYears = daysBetween(e.joinedOn, e.exitOn ?? todayDate) / 365;
  const last14 = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(Date.parse(`${todayDate}T00:00:00Z`) - (13 - i) * 864e5).toISOString().slice(0, 10);
    return { d, r: attendanceFor(e, d, overrides) };
  });

  const cycleSkill = async (wc: string) => {
    if (!canEditSkills) return;
    const cur = e.skills[wc] ?? 0;
    const next = ((cur + 1) % 4) as 0 | 1 | 2 | 3;
    try {
      await update(e.id, { skills: { ...e.skills, [wc]: next }, workCentres: next >= 2 ? [...new Set([...e.workCentres, wc])] : e.workCentres.filter((w) => w !== wc) }, role.user);
      toast.success(`${availableWorkCentres.find((w) => w.id === wc)?.name}: ${SKILL_LEVEL[next]}`, { description: next >= 2 ? "Can be assigned jobs on this work centre" : "Removed from terminal job list for this work centre" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save skill change");
    }
  };

  const saveRate = async () => {
    const v = Number(rate);
    if (!Number.isFinite(v) || v < 0 || v > 2000) return toast.error("Enter a labour rate between ₹0 and ₹2,000 per hour");
    try {
      await update(e.id, { labourRate: v }, role.user);
      await logNote(e.id, role.user, `Labour rate changed to ₹${v}/h — applies to job cards from today (order costing, FR-MF-06)`);
      setRate(null);
      toast.success("Labour rate updated", { description: "Recorded in the audit log" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save labour rate");
    }
  };

  return (
    <>
    <FormPage
      crumbs={[{ label: "People", href: "/hr/employees" }, { label: "Employees", href: "/hr/employees" }, { label: e.name }]}
      actions={
        <>
          <Button variant="primary" disabled={!e.phone} onClick={() => window.location.assign(`tel:${e.phone}`)}>Call employee</Button>
          <Button onClick={() => window.print()}>Print / PDF</Button>
          {["owner", "manager", "production", "accountant"].includes(role.key) && <Button onClick={() => setEditOpen(true)}><Pencil /> Edit employee</Button>}
          {e.operatorId && (
            <Link href="/settings/terminals" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-sm font-medium shadow-xs hover:bg-surface-3">
              <QrCode className="size-4" /> Badge & PIN
            </Link>
          )}
        </>
      }
      status={isActive(e) ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Exited {formatDate(e.exitOn)}</Badge>}
      chatter={<Chatter activities={e.activities} onLog={(t) => {
        void logNote(e.id, role.user, t).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not save note"));
      }} />}
    >
      <Sheet>
        <SmartButtons>
          <SmartButton icon={<CalendarCheck />} label={`Present · ${currentMonthLabel}`} value={`${sum.present}/${sum.counted - sum.off}`} href="/hr/attendance" />
          <SmartButton icon={<Clock />} label={`OT hours · ${currentMonthLabel}`} value={formatNum(sum.ot)} href="/hr/payroll" />
          <SmartButton icon={<CalendarDays />} label={pendingLeave ? `${pendingLeave} pending` : "EL balance"} value={`${elBal} d`} href="/hr/leave" />
          {e.operatorId && <SmartButton icon={<Wrench />} label="Job cards" value="Shop floor" href="/manufacturing/job-cards" />}
        </SmartButtons>

        <div className="mb-6 flex flex-wrap items-center gap-4">
          <Avatar e={e} size="lg" />
          <div className="min-w-0">
            <div className="text-xs font-medium tracking-wide text-ink-3 uppercase">{e.code}</div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{e.name}</h1>
              {e.nameHi && <span className="text-lg text-ink-3">{e.nameHi}</span>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-2">
              {e.designation} · {e.department}
              <TypeBadge type={e.type} />
              {e.operatorId && <Badge tone="brand" dot={false}><KeyRound className="size-3" /> Terminal PIN</Badge>}
            </div>
          </div>
        </div>

        <FieldGrid>
          <Field label="Department"><ReadValue>{e.department}</ReadValue></Field>
          <Field label="Date of joining"><ReadValue>{formatDate(e.joinedOn)} <span className="text-ink-3">· {tenureYears.toFixed(1)} yrs</span></ReadValue></Field>
          <Field label="Employment type"><ReadValue>{e.type === "contract" ? `Contract · ${e.agency}` : e.type === "trainee" ? "Trainee / apprentice" : "Permanent"}</ReadValue></Field>
          <Field label="Default shift"><ReadValue>Shift {e.defaultShift} · {{ A: "07:00-15:30", B: "15:30-00:00", C: "23:30-07:00" }[e.defaultShift]}</ReadValue></Field>
          <Field label="Mobile"><ReadValue>{e.phone}</ReadValue></Field>
          <Field label="Work centres">
            <ReadValue>
              {e.workCentres.length ? (
                <span className="flex flex-wrap gap-1">{e.workCentres.map((w) => <Badge key={w} tone="neutral" dot={false}>{availableWorkCentres.find((x) => x.id === w)?.name ?? w}</Badge>)}</span>
              ) : (
                <span className="text-ink-3">Indirect staff</span>
              )}
            </ReadValue>
          </Field>
        </FieldGrid>

        <Notebook
          tabs={[
            {
              key: "skills",
              label: "Skills matrix",
              count: Object.values(e.skills).filter((v) => v >= 2).length,
              content: (
                <div>
                  <p className="mb-3 text-xs text-ink-3">
                    Work-centre certifications determine where an employee may be assigned. {canEditSkills ? "Click a level to change it." : "Only the production head can change levels."}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {availableWorkCentres.map((w) => {
                      const lvl = e.skills[w.id] ?? 0;
                      return (
                        <button
                          key={w.id}
                          disabled={!canEditSkills}
                          onClick={() => void cycleSkill(w.id)}
                          className={cn("flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors", lvl >= 2 ? "border-primary-200 bg-primary-50/60" : "border-line bg-surface", canEditSkills && "hover:border-line-strong")}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{w.name}</span>
                            <span className="block font-mono text-2xs text-ink-3">{w.code} · {w.type}</span>
                          </span>
                          <span className="flex flex-col items-end gap-1">
                            <span className="flex gap-0.5" aria-hidden>
                              {[1, 2, 3].map((n) => <span key={n} className={cn("h-1.5 w-4 rounded-full", n <= lvl ? "bg-primary-600" : "bg-line")} />)}
                            </span>
                            <span className={cn("text-2xs font-medium", lvl ? "text-primary-700" : "text-ink-3")}>{SKILL_LEVEL[lvl]}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ),
            },
            {
              key: "att",
              label: "Attendance",
              content: (
                <div>
                  <div className="mb-3 flex flex-wrap gap-4 text-sm">
                    <span><span className="font-semibold">{sum.present}</span> <span className="text-ink-3">present</span></span>
                    <span><span className="font-semibold">{sum.late}</span> <span className="text-ink-3">late</span></span>
                    <span><span className="font-semibold">{sum.absent}</span> <span className="text-ink-3">absent</span></span>
                    <span><span className="font-semibold">{sum.leave}</span> <span className="text-ink-3">leave</span></span>
                    <span className="text-ink-3">· {currentMonthLabel} {todayDate.slice(0, 4)}</span>
                  </div>
                  <div className="overflow-hidden rounded-lg border border-line">
                    <table className="w-full text-sm">
                      <thead className="bg-surface-2 text-xs text-ink-3">
                        <tr><th className="px-3 py-2 text-left font-semibold">Date</th><th className="px-3 py-2 text-left font-semibold">Status</th><th className="px-3 py-2 text-left font-semibold">In</th><th className="px-3 py-2 text-left font-semibold">Out</th><th className="px-3 py-2 text-right font-semibold">OT h</th><th className="hidden px-3 py-2 text-left font-semibold sm:table-cell">Source</th></tr>
                      </thead>
                      <tbody>
                        {[...last14].reverse().map(({ d, r }) => (
                          <tr key={d} className="border-t border-line">
                            <td className="px-3 py-2">{formatDate(d)}</td>
                            <td className="px-3 py-2">{r ? <AttBadge status={r.status} /> : <span className="text-ink-3">—</span>}</td>
                            <td className="tabular px-3 py-2">{r?.in ?? "—"}</td>
                            <td className="tabular px-3 py-2">{r?.out ?? (r?.in ? <span className="text-success">on shift</span> : "—")}</td>
                            <td className="tabular px-3 py-2 text-right">{r?.otHours || "—"}</td>
                            <td className="hidden px-3 py-2 text-ink-3 capitalize sm:table-cell">{r ? (r.source === "terminal" ? "Shop-floor terminal" : r.source) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ),
            },
            {
              key: "leave",
              label: "Leave",
              content: (
                <div className="grid gap-3 sm:grid-cols-3">
                  {(["CL", "SL", "EL"] as LeaveType[]).map((t) => {
                    const used = leaveUsed[e.id]?.[t] ?? 0;
                    const q = LEAVE_TYPES[t].quota;
                    return (
                      <div key={t} className="rounded-lg border border-line p-3">
                        <div className="flex items-center justify-between text-xs text-ink-3"><span>{LEAVE_TYPES[t].label}</span><span className="font-mono">{t}</span></div>
                        <div className="tabular mt-1 text-xl font-semibold">{q - used} <span className="text-sm font-normal text-ink-3">of {q} days left</span></div>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-primary-600" style={{ width: `${Math.min(100, (used / q) * 100)}%` }} /></div>
                      </div>
                    );
                  })}
                </div>
              ),
            },
            {
              key: "statutory",
              label: "Statutory & bank",
              content: (
                <FieldGrid>
                  <Field label="UAN (EPF)"><ReadValue mono>{e.uan ?? <span className="font-sans text-ink-3">{e.type === "contract" ? "Covered by agency PF code" : "Not enrolled"}</span>}</ReadValue></Field>
                  <Field label="ESIC IP no."><ReadValue mono>{e.esic ?? <span className="font-sans text-ink-3">Not applicable</span>}</ReadValue></Field>
                  <Field label="PAN"><ReadValue mono>{e.pan ? maskPan(e.pan) : "Not stored"}</ReadValue></Field>
                  <Field label="Aadhaar"><ReadValue mono>{e.aadhaarLast4 ? `XXXX XXXX ${e.aadhaarLast4}` : "Not stored"}</ReadValue></Field>
                  <Field label="Bank"><ReadValue>{e.bank.name || "Not stored"}</ReadValue></Field>
                  <Field label="Account"><ReadValue mono>{e.bank.account ? `${maskAccount(e.bank.account)} · ${e.bank.ifsc}` : "Not stored"}</ReadValue></Field>
                  <Field label="Date of birth"><ReadValue>{e.dob ? formatDate(e.dob) : "Not provided"}</ReadValue></Field>
                  <Field label="Address"><ReadValue>{e.address || "Not provided"}</ReadValue></Field>
                  <p className="text-xs text-ink-3 lg:col-span-2"><Lock className="mr-1 inline size-3" />Bank and statutory identifiers are not collected here. Store them in your authorized payroll system.</p>
                </FieldGrid>
              ),
            },
            ...(canSeeHrPay
              ? [
                  {
                    key: "pay",
                    label: "Pay & costing",
                    content: (
                      <FieldGrid>
                        <Field label="Pay basis"><ReadValue>{PAY_BASIS[e.payBasis]}</ReadValue></Field>
                        <Field label={e.payBasis === "monthly" ? "Monthly gross" : e.payBasis === "daily" ? "Day wage" : "Rate per piece"}>
                          <ReadValue>{e.payBasis === "piece_rate" ? `₹${e.payRate.toFixed(2)} / good piece` : formatINR(e.payRate)}</ReadValue>
                        </Field>
                        <Field label="Labour rate" hint="Used for job-card labour cost in order costing (FR-MF-06)">
                          {rate === null ? (
                            <div className="flex items-center gap-2">
                              <ReadValue>{e.labourRate ? `${formatINR(e.labourRate)} / hour` : "Indirect — absorbed in overhead"}</ReadValue>
                              {(role.key === "owner" || role.key === "accountant") && <Button size="xs" variant="ghost" onClick={() => setRate(String(e.labourRate))}>Edit</Button>}
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <Input type="number" min={0} value={rate} onChange={(ev) => setRate(ev.target.value)} className="w-28" aria-label="Labour rate per hour" autoFocus />
                              <Button size="sm" variant="primary" onClick={() => void saveRate()}>Save</Button>
                              <Button size="sm" variant="ghost" onClick={() => setRate(null)}>Cancel</Button>
                            </div>
                          )}
                        </Field>
                        <Field label="OT rate"><ReadValue>2× ordinary rate <span className="text-ink-3">· Factories Act s.59</span></ReadValue></Field>
                      </FieldGrid>
                    ),
                  },
                ]
              : []),
            {
              key: "docs",
              label: "Documents",
              count: e.documents.length,
              content: (
                <div>
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {e.documents.map((d) => (
                      <li key={d.name} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                        <FileText className="size-4 text-ink-3" />
                        <span className="flex-1">{d.name}</span>
                        <span className="text-xs text-ink-3">Uploaded {formatDate(d.uploadedOn)}</span>
                        <Tip label="Download unavailable"><Button size="icon-sm" variant="ghost" aria-label={`Download ${d.name}`} disabled>—</Button></Tip>
                      </li>
                    ))}
                    {e.documents.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-3">No documents yet</li>}
                  </ul>
                  <p className="mt-3 text-xs text-ink-3">Secure document storage is not configured for this workspace.</p>
                </div>
              ),
            },
          ]}
        />
      </Sheet>
    </FormPage>
    <EmployeeEditDialog key={`${e.id}:${editOpen}`} employee={e} open={editOpen} onOpenChange={setEditOpen} />
    </>
  );
}

function EmployeeEditDialog({
  employee,
  open,
  onOpenChange,
}: {
  employee: NonNullable<ReturnType<typeof useHr.getState>["employees"][number]>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const role = useRole();
  const update = useHr((state) => state.updateEmployee);
  const [form, setForm] = React.useState({
    name: employee.name,
    nameHi: employee.nameHi,
    department: employee.department,
    designation: employee.designation,
    type: employee.type,
    agency: employee.agency ?? "",
    joinedOn: employee.joinedOn,
    exitOn: employee.exitOn ?? "",
    phone: employee.phone === "—" ? "" : employee.phone,
    defaultShift: employee.defaultShift,
    payBasis: employee.payBasis,
    payRate: String(employee.payRate),
  });
  const [error, setError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const canEditPay = role.key === "owner" || role.key === "accountant";
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));

  const save = async () => {
    if (!form.name.trim() || !form.designation.trim() || !form.joinedOn) return setError("Name, designation, and joining date are required");
    if (form.type === "contract" && !form.agency.trim()) return setError("Contract employees must have a contractor agency");
    if (form.exitOn && form.exitOn < form.joinedOn) return setError("Exit date cannot be before joining date");
    const payRate = Number(form.payRate);
    if (canEditPay && (!Number.isFinite(payRate) || payRate < 0)) return setError("Pay rate must be a non-negative number");
    setSaving(true);
    try {
      await update(employee.id, {
        name: form.name.trim(),
        nameHi: form.nameHi.trim(),
        department: form.department,
        designation: form.designation.trim(),
        type: form.type,
        agency: form.type === "contract" ? form.agency.trim() : "",
        joinedOn: form.joinedOn,
        exitOn: form.exitOn,
        phone: form.phone.trim(),
        defaultShift: form.defaultShift,
        ...(canEditPay ? { payBasis: form.payBasis, payRate } : {}),
      }, role.user);
      toast.success("Employee record updated");
      onOpenChange(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save employee");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Edit ${employee.code}`}
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save changes"}</Button></>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field layout="vertical" label="Full name" required htmlFor="edit-emp-name"><Input id="edit-emp-name" value={form.name} onChange={(event) => set("name", event.target.value)} /></Field>
        <Field layout="vertical" label="Name in Hindi" htmlFor="edit-emp-hi"><Input id="edit-emp-hi" value={form.nameHi} onChange={(event) => set("nameHi", event.target.value)} /></Field>
        <Field layout="vertical" label="Department" htmlFor="edit-emp-dept">
          <Select id="edit-emp-dept" value={form.department} onChange={(event) => set("department", event.target.value as Employee["department"])}>
            {(["Production", "Quality", "Stores", "Maintenance", "Accounts", "Sales", "Admin"] as Employee["department"][]).map((department) => <option key={department}>{department}</option>)}
          </Select>
        </Field>
        <Field layout="vertical" label="Designation" required htmlFor="edit-emp-title"><Input id="edit-emp-title" value={form.designation} onChange={(event) => set("designation", event.target.value)} /></Field>
        <Field layout="vertical" label="Employment type" htmlFor="edit-emp-type">
          <Select id="edit-emp-type" value={form.type} onChange={(event) => set("type", event.target.value as Employee["type"])}>
            <option value="permanent">Permanent</option><option value="contract">Contract</option><option value="trainee">Trainee</option>
          </Select>
        </Field>
        <Field layout="vertical" label="Contractor agency" htmlFor="edit-emp-agency"><Input id="edit-emp-agency" disabled={form.type !== "contract"} value={form.agency} onChange={(event) => set("agency", event.target.value)} /></Field>
        <Field layout="vertical" label="Joining date" htmlFor="edit-emp-joined"><Input id="edit-emp-joined" type="date" value={form.joinedOn} onChange={(event) => set("joinedOn", event.target.value)} /></Field>
        <Field layout="vertical" label="Exit date" hint="Leave blank while employed" htmlFor="edit-emp-exit"><Input id="edit-emp-exit" type="date" value={form.exitOn} onChange={(event) => set("exitOn", event.target.value)} /></Field>
        <Field layout="vertical" label="Mobile" htmlFor="edit-emp-phone"><Input id="edit-emp-phone" value={form.phone} onChange={(event) => set("phone", event.target.value)} /></Field>
        <Field layout="vertical" label="Default shift" htmlFor="edit-emp-shift">
          <Select id="edit-emp-shift" value={form.defaultShift} onChange={(event) => set("defaultShift", event.target.value as Employee["defaultShift"])}>
            <option value="A">Shift A</option><option value="B">Shift B</option><option value="C">Shift C</option>
          </Select>
        </Field>
        {canEditPay && <>
          <Field layout="vertical" label="Pay basis" htmlFor="edit-emp-pay-basis">
            <Select id="edit-emp-pay-basis" value={form.payBasis} onChange={(event) => set("payBasis", event.target.value as Employee["payBasis"])}>
              <option value="monthly">Monthly</option><option value="daily">Daily wage</option><option value="piece_rate">Piece rate</option>
            </Select>
          </Field>
          <Field layout="vertical" label="Rate" htmlFor="edit-emp-pay-rate"><Input id="edit-emp-pay-rate" type="number" min={0} step="0.01" value={form.payRate} onChange={(event) => set("payRate", event.target.value)} /></Field>
        </>}
        {error && <p role="alert" className="text-sm text-danger sm:col-span-2">{error}</p>}
      </div>
    </Dialog>
  );
}
