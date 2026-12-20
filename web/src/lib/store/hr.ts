"use client";

import { create } from "zustand";
import type { Activity } from "@/components/erp/form-view";
import { operators } from "@/lib/data/masters";
import { tenantApi } from "@/lib/tenant-sync";
import { useApp } from "@/lib/store/app";
import { TODAY } from "@/lib/utils";
import { toast } from "sonner";

/**
 * People (lean HR) — employee master with labour rate (arch §3 G2, FR-HR-01 P1),
 * attendance, shift roster, leave and monthly payroll inputs. Payroll calculation itself
 * stays with the payroll provider / Tally (full HRMS is a PRD non-goal).
 */

export type EmpType = "permanent" | "contract" | "trainee";
export type PayBasis = "monthly" | "daily" | "piece_rate";

export interface Employee {
  id: string;
  code: string;
  name: string;
  nameHi: string;
  /** Operator id when the employee signs in on shop-floor terminals. */
  operatorId?: string;
  department: "Production" | "Quality" | "Stores" | "Maintenance" | "Accounts" | "Sales" | "Admin";
  designation: string;
  type: EmpType;
  agency?: string;
  joinedOn: string;
  exitOn?: string;
  phone: string;
  gender: "M" | "F";
  dob: string;
  address: string;
  uan?: string;
  esic?: string;
  pan: string;
  aadhaarLast4: string;
  bank: { name: string; account: string; ifsc: string };
  payBasis: PayBasis;
  /** Monthly gross (monthly), day wage (daily) or rate per piece (piece_rate). */
  payRate: number;
  labourRate: number;
  defaultShift: "A" | "B" | "C";
  workCentres: string[];
  /** Certification level per work centre: 0 none, 1 trainee, 2 certified, 3 trainer. */
  skills: Record<string, 0 | 1 | 2 | 3>;
  documents: { name: string; uploadedOn: string; expires?: string }[];
  activities: Activity[];
}

export type AttStatus = "present" | "absent" | "half_day" | "late" | "leave" | "weekly_off" | "holiday" | "awaited";
export type AttSource = "terminal" | "biometric" | "manual";

export interface AttRecord {
  empId: string;
  date: string;
  status: AttStatus;
  in?: string;
  out?: string;
  source: AttSource;
  otHours: number;
  note?: string;
}

export type RosterShift = "A" | "B" | "C" | "O";

export const ROSTER_SHIFTS: Record<RosterShift, { label: string; time: string; tone: string }> = {
  A: { label: "A", time: "07:00-15:30", tone: "bg-info-bg text-info border-info/25" },
  B: { label: "B", time: "15:30-00:00", tone: "bg-progress-bg text-progress border-progress/25" },
  C: { label: "C", time: "23:30-07:00", tone: "bg-brand-900 text-white border-brand-900" },
  O: { label: "Off", time: "Weekly off", tone: "bg-surface-3 text-ink-3 border-line" },
};

/** Minimum heads per shift for the plant (coverage row). */
export const SHIFT_MIN: Record<Exclude<RosterShift, "O">, number> = { A: 7, B: 4, C: 1 };

export type LeaveType = "CL" | "SL" | "EL" | "LWP";

export const LEAVE_TYPES: Record<LeaveType, { label: string; quota: number }> = {
  CL: { label: "Casual leave", quota: 8 },
  SL: { label: "Sick leave", quota: 7 },
  EL: { label: "Earned leave", quota: 15 },
  LWP: { label: "Leave without pay", quota: 0 },
};

export interface LeaveRequest {
  id: string;
  number: string;
  empId: string;
  type: LeaveType;
  from: string;
  to: string;
  days: number;
  reason: string;
  appliedOn: string;
  status: "pending" | "approved" | "rejected";
  decidedBy?: string;
  comment?: string;
}

export interface PayrollInput {
  empId: string;
  advance: number;
  /** Good pieces reported on job cards in the month (piece-rate earnings). */
  goodQty: number;
  incentive: number;
}

/* ---------------- Seed ---------------- */

const act = (id: string, at: string, user: string, kind: Activity["kind"], text: string): Activity => ({ id, at, user, kind, text, device: "Chrome · Windows" });

const opEmp = (o: (typeof operators)[number], i: number, extra: Partial<Employee>): Employee => ({
  id: `e${i + 1}`,
  code: `EMP-${String(1001 + i)}`,
  name: o.name,
  nameHi: o.nameHi,
  operatorId: o.id,
  department: "Production",
  designation: "Machine operator",
  type: "permanent",
  joinedOn: "2021-06-14",
  phone: `+91 98${(220 + i * 7).toString().padStart(3, "0")} ${(41000 + i * 1311).toString().slice(0, 5)}`,
  gender: "M",
  dob: "1990-03-12",
  address: "Bhosari, Pune 411026",
  uan: `1009${(55123400 + i * 977).toString()}`,
  esic: `33000${(712340 + i * 131).toString()}`,
  pan: `ABCP${String.fromCharCode(75 + i)}${4100 + i * 37}K`,
  aadhaarLast4: String(4821 + i * 113).slice(-4),
  bank: { name: "Bank of Maharashtra", account: `6012${(38920011 + i * 7331).toString()}`, ifsc: "MAHB0001022" },
  payBasis: "monthly",
  payRate: Math.round(o.labourRate * 8 * 26 / 100) * 100,
  labourRate: o.labourRate,
  defaultShift: o.shift,
  workCentres: o.workCentres,
  skills: Object.fromEntries(o.workCentres.map((w, k) => [w, k === 0 ? 3 : 2])) as Employee["skills"],
  documents: [
    { name: "Appointment letter.pdf", uploadedOn: "2021-06-14" },
    { name: "Aadhaar (masked).pdf", uploadedOn: "2021-06-14" },
  ],
  activities: [act(`a${i}1`, "2026-04-01T10:00:00", "Rajesh Agarwal", "updated", "Annual increment applied · labour rate revised"), act(`a${i}0`, "2021-06-14T09:30:00", "System", "created", "Employee created from onboarding import")],
  ...extra,
});

const seedEmployees: Employee[] = [
  opEmp(operators[0], 0, { designation: "Senior CNC setter", joinedOn: "2018-02-05", skills: { wc1: 3, wc2: 3, wc3: 2, wc6: 1 } }),
  opEmp(operators[1], 1, { designation: "CNC operator", joinedOn: "2020-08-17", skills: { wc1: 2, wc6: 2, wc2: 1 } }),
  opEmp(operators[2], 2, { designation: "Drill & inspection operator", gender: "F", joinedOn: "2022-01-10", skills: { wc6: 2, wc7: 3 } }),
  opEmp(operators[3], 3, { designation: "CNC / VMC operator", joinedOn: "2019-11-04", skills: { wc2: 3, wc3: 2, wc1: 2 } }),
  opEmp(operators[4], 4, { designation: "Press operator", payBasis: "piece_rate", payRate: 1.6, joinedOn: "2023-03-01", skills: { wc4: 2, wc5: 2 } }),
  opEmp(operators[5], 5, { designation: "Packing operator", gender: "F", type: "contract", agency: "Sai Manpower Services", payBasis: "daily", payRate: 620, joinedOn: "2025-07-21", uan: undefined, skills: { wc7: 2 } }),
  {
    ...opEmp(operators[0], 6, {}),
    operatorId: undefined, name: "Prakash Deshmukh", nameHi: "प्रकाश देशमुख", department: "Production", designation: "Production head",
    joinedOn: "2016-09-01", payRate: 92000, labourRate: 0, defaultShift: "A", workCentres: [], skills: { wc1: 3, wc2: 3, wc3: 3, wc4: 2 },
  },
  {
    ...opEmp(operators[0], 7, {}),
    operatorId: undefined, name: "Santosh Kale", nameHi: "संतोष काले", department: "Stores", designation: "Store keeper",
    joinedOn: "2019-04-15", payRate: 38000, labourRate: 0, workCentres: [], skills: {},
  },
  {
    ...opEmp(operators[0], 8, {}),
    operatorId: undefined, name: "Meera Iyer", nameHi: "मीरा अय्यर", gender: "F", department: "Accounts", designation: "Accountant",
    joinedOn: "2020-01-06", payRate: 56000, labourRate: 0, workCentres: [], skills: {},
  },
  {
    ...opEmp(operators[0], 9, {}),
    operatorId: undefined, name: "Neha Kulkarni", nameHi: "नेहा कुलकर्णी", gender: "F", department: "Sales", designation: "Sales & purchase executive",
    joinedOn: "2022-06-20", payRate: 42000, labourRate: 0, workCentres: [], skills: {},
  },
  {
    ...opEmp(operators[0], 10, {}),
    operatorId: undefined, name: "Dinesh Pawar", nameHi: "दिनेश पवार", department: "Maintenance", designation: "Maintenance fitter",
    joinedOn: "2017-10-02", payRate: 34000, labourRate: 160, defaultShift: "B", workCentres: ["wc3", "wc4"], skills: { wc3: 2, wc4: 2, wc1: 1 },
  },
  {
    ...opEmp(operators[0], 11, {}),
    operatorId: undefined, name: "Kavita Shinde", nameHi: "कविता शिंदे", gender: "F", department: "Quality", designation: "QC inspector",
    joinedOn: "2021-12-01", payRate: 31000, labourRate: 140, workCentres: ["wc7"], skills: { wc7: 3, wc6: 1 },
  },
  {
    ...opEmp(operators[0], 12, {}),
    operatorId: undefined, name: "Rahul Gaikwad", nameHi: "राहुल गायकवाड़", department: "Production", designation: "Welder", type: "contract", agency: "Sai Manpower Services",
    joinedOn: "2026-02-09", payBasis: "daily", payRate: 700, labourRate: 165, defaultShift: "B", workCentres: ["wc5"], skills: { wc5: 2 }, uan: undefined,
  },
  {
    ...opEmp(operators[0], 13, {}),
    operatorId: undefined, name: "Akash Bhosale", nameHi: "आकाश भोसले", department: "Production", designation: "ITI trainee — turning", type: "trainee",
    joinedOn: "2026-07-01", payRate: 15000, labourRate: 90, workCentres: ["wc1", "wc2"], skills: { wc1: 1, wc2: 1 }, uan: undefined, esic: undefined,
  },
  {
    ...opEmp(operators[0], 14, {}),
    operatorId: undefined, name: "Ganesh Lokhande", nameHi: "गणेश लोखंडे", department: "Production", designation: "Night-shift operator", type: "contract", agency: "Balaji Labour Contractors",
    joinedOn: "2025-11-17", payBasis: "daily", payRate: 650, labourRate: 150, defaultShift: "C", workCentres: ["wc4", "wc6"], skills: { wc4: 2, wc6: 1 }, uan: undefined,
  },
  {
    ...opEmp(operators[0], 15, {}),
    operatorId: undefined, name: "Sachin Wagh", nameHi: "सचिन वाघ", department: "Production", designation: "Helper", type: "contract", agency: "Balaji Labour Contractors",
    joinedOn: "2025-03-03", exitOn: "2026-09-20", payBasis: "daily", payRate: 560, labourRate: 110, defaultShift: "C", workCentres: ["wc4"], skills: { wc4: 1 }, uan: undefined,
  },
];

/** Deterministic pseudo-random in [0,1) from a string (stable mock data). */
function rand(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

const HOLIDAYS: Record<string, string> = { "2026-09-14": "Ganesh Chaturthi" };
export const holidayName = (iso: string) => HOLIDAYS[iso];

const SHIFT_IN: Record<string, string> = { A: "07:00", B: "15:30", C: "23:30" };
const SHIFT_OUT: Record<string, string> = { A: "15:30", B: "00:00", C: "07:00" };

function addMin(t: string, m: number) {
  const [h, mm] = t.split(":").map(Number);
  const tot = (h * 60 + mm + m + 1440) % 1440;
  return `${pad(Math.floor(tot / 60))}:${pad(tot % 60)}`;
}

/** Generated attendance for an employee on a date (before manual regularisations). */
export function baseAttendance(e: Employee, date: string): AttRecord | null {
  if (date < e.joinedOn || (e.exitOn && date > e.exitOn) || date > TODAY) return null;
  if (holidayName(date)) {
    // Production runs on festival holidays only for OT volunteers.
    if (e.department === "Production" && rand(e.id + date) < 0.3) {
      return { empId: e.id, date, status: "present", in: SHIFT_IN[e.defaultShift], out: SHIFT_OUT[e.defaultShift], source: "terminal", otHours: 8.5, note: "Holiday working — double OT" };
    }
    return { empId: e.id, date, status: "holiday", source: "manual", otHours: 0 };
  }
  if (weekday(date) === 0) return { empId: e.id, date, status: "weekly_off", source: "manual", otHours: 0 };
  const r = rand(e.id + date);
  const source: AttSource = e.operatorId ? "terminal" : e.department === "Production" || e.department === "Maintenance" || e.department === "Quality" ? "biometric" : "biometric";
  const sIn = SHIFT_IN[e.defaultShift];
  const sOut = SHIFT_OUT[e.defaultShift];
  // Today (data as of 14:00): shift B has not started; shift A is still clocked in.
  if (date === TODAY && e.defaultShift === "B") return { empId: e.id, date, status: "awaited", source, otHours: 0 };
  const stillIn = date === TODAY && e.defaultShift === "A";
  if (r < 0.04) return { empId: e.id, date, status: "absent", source, otHours: 0 };
  if (r < 0.07) return { empId: e.id, date, status: "leave", source: "manual", otHours: 0, note: "Approved leave" };
  if (r < 0.1 && !stillIn) return { empId: e.id, date, status: "half_day", in: sIn, out: addMin(sIn, 270), source, otHours: 0 };
  if (r < 0.18) return { empId: e.id, date, status: "late", in: addMin(sIn, 12 + Math.round(r * 200) % 30), out: stillIn ? undefined : sOut, source, otHours: 0 };
  const ot = stillIn ? 0 : r > 0.82 ? (r > 0.93 ? 4 : 2) : 0;
  return { empId: e.id, date, status: "present", in: addMin(sIn, -Math.round(r * 50) % 10), out: stillIn ? undefined : ot ? addMin(sOut, ot * 60) : sOut, source, otHours: ot };
}

const seedLeave: LeaveRequest[] = [
  { id: "lv1", number: "LV-2026-0141", empId: "e2", type: "CL", from: "2026-10-05", to: "2026-10-06", days: 2, reason: "Family function in Satara", appliedOn: "2026-09-29", status: "pending" },
  { id: "lv2", number: "LV-2026-0142", empId: "e12", type: "SL", from: "2026-10-01", to: "2026-10-03", days: 3, reason: "Viral fever — medical certificate attached", appliedOn: "2026-10-01", status: "approved", decidedBy: "Prakash Deshmukh" },
  { id: "lv3", number: "LV-2026-0143", empId: "e4", type: "EL", from: "2026-10-19", to: "2026-10-24", days: 6, reason: "Diwali — travelling to native place (Azamgarh)", appliedOn: "2026-09-25", status: "pending" },
  { id: "lv4", number: "LV-2026-0138", empId: "e3", type: "CL", from: "2026-09-22", to: "2026-09-22", days: 1, reason: "Child's school PTM", appliedOn: "2026-09-18", status: "approved", decidedBy: "Prakash Deshmukh" },
  { id: "lv5", number: "LV-2026-0136", empId: "e11", type: "EL", from: "2026-09-08", to: "2026-09-12", days: 5, reason: "Ganpati festival", appliedOn: "2026-08-28", status: "approved", decidedBy: "Prakash Deshmukh" },
  { id: "lv6", number: "LV-2026-0135", empId: "e5", type: "CL", from: "2026-09-15", to: "2026-09-16", days: 2, reason: "Personal work", appliedOn: "2026-09-13", status: "rejected", decidedBy: "Prakash Deshmukh", comment: "Press order PO-DML due — please take after 25-Sep" },
  { id: "lv7", number: "LV-2026-0144", empId: "e9", type: "EL", from: "2026-10-26", to: "2026-10-30", days: 5, reason: "Annual vacation", appliedOn: "2026-10-01", status: "pending" },
  { id: "lv8", number: "LV-2026-0139", empId: "e1", type: "SL", from: "2026-09-24", to: "2026-09-24", days: 1, reason: "Dental appointment", appliedOn: "2026-09-24", status: "approved", decidedBy: "Rajesh Agarwal" },
];

/** Leave used before the requests above (opening for FY 2026-27). */
const seedUsed: Record<string, Partial<Record<LeaveType, number>>> = {
  e1: { CL: 3, SL: 1, EL: 4 }, e2: { CL: 5, SL: 2 }, e3: { CL: 2, EL: 6 }, e4: { CL: 4, SL: 3, EL: 2 }, e5: { CL: 6, SL: 1 },
  e7: { CL: 1, EL: 5 }, e8: { CL: 2, SL: 4 }, e9: { CL: 3, EL: 3 }, e10: { CL: 2 }, e11: { CL: 4, SL: 2, EL: 5 }, e12: { CL: 1, SL: 4 }, e14: { CL: 1 },
};

const WEEK_START = "2026-09-28";

function seedRoster(emps: Employee[]): Record<string, RosterShift[]> {
  const out: Record<string, RosterShift[]> = {};
  emps.forEach((e) => {
    if (e.exitOn) return;
    out[e.id] = Array.from({ length: 7 }, (_, d) => (d === 6 ? "O" : e.defaultShift));
  });
  // A few realistic deviations: rotation and a mid-week swap.
  out.e2 = ["A", "A", "B", "B", "B", "B", "O"];
  out.e13 = ["B", "B", "B", "O", "B", "B", "B"];
  out.e15 = ["C", "C", "C", "C", "C", "O", "C"];
  return out;
}

const seedPayroll: PayrollInput[] = [
  { empId: "e1", advance: 0, goodQty: 0, incentive: 1500 },
  { empId: "e2", advance: 3000, goodQty: 0, incentive: 800 },
  { empId: "e3", advance: 0, goodQty: 0, incentive: 0 },
  { empId: "e4", advance: 5000, goodQty: 0, incentive: 1200 },
  { empId: "e5", advance: 0, goodQty: 14820, incentive: 0 },
  { empId: "e6", advance: 1000, goodQty: 0, incentive: 0 },
  { empId: "e13", advance: 2000, goodQty: 0, incentive: 0 },
  { empId: "e15", advance: 0, goodQty: 0, incentive: 500 },
];

/* ---------------- Store ---------------- */

interface HrState {
  mode: "demo" | "api";
  loaded: boolean;
  employees: Employee[];
  /** Regularised / manual attendance records keyed `${empId}|${date}`. */
  overrides: Record<string, AttRecord>;
  weekStart: string;
  roster: Record<string, RosterShift[]>;
  rosterPublishedAt?: string;
  payrollMonth: string;
  leave: LeaveRequest[];
  leaveUsed: Record<string, Partial<Record<LeaveType, number>>>;
  payroll: PayrollInput[];
  lockedMonths: string[];
  loadTenant: (options?: { month?: string; weekStart?: string }) => Promise<void>;
  resetToDemo: () => void;
  createEmployee: (employee: Omit<Employee, "id" | "code" | "activities">, user: string) => Promise<Employee>;
  regularise: (rec: AttRecord, by: string) => Promise<void>;
  cycleShift: (empId: string, day: number) => Promise<void>;
  selectRosterWeek: (weekStart: string) => Promise<void>;
  publishRoster: () => Promise<void>;
  copyRosterToNextWeek: () => Promise<void>;
  selectPayrollMonth: (month: string) => Promise<void>;
  decideLeave: (id: string, status: "approved" | "rejected", by: string, comment?: string) => Promise<void>;
  applyLeave: (req: Omit<LeaveRequest, "id" | "number" | "status" | "appliedOn">) => Promise<LeaveRequest>;
  updatePayroll: (empId: string, month: string, patch: Partial<PayrollInput>) => Promise<void>;
  lockMonth: (month: string) => Promise<void>;
  logNote: (empId: string, user: string, text: string) => Promise<void>;
  updateEmployee: (id: string, patch: Partial<Employee>, user?: string) => Promise<void>;
}

const CYCLE: RosterShift[] = ["A", "B", "C", "O"];

const mondayOf = (iso: string) => {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  const offset = (day + 6) % 7;
  return new Date(Date.parse(`${iso}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
};
const currentIsoDay = () => new Date().toISOString().slice(0, 10);
const weekAfter = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
const makeActivity = (user: string, kind: Activity["kind"], text: string): Activity =>
  act(`a${crypto.randomUUID()}`, new Date().toISOString(), user, kind, text);

let tenantGeneration = 0;
let tenantLoadSequence = 0;
let loadedTenantId: string | null = null;

const demoState = (): Pick<HrState, "mode" | "loaded" | "employees" | "overrides" | "weekStart" | "roster" | "rosterPublishedAt" | "leave" | "leaveUsed" | "payroll" | "payrollMonth" | "lockedMonths"> => ({
  mode: "demo",
  loaded: true,
  employees: seedEmployees,
  overrides: {},
  weekStart: WEEK_START,
  roster: seedRoster(seedEmployees),
  rosterPublishedAt: undefined,
  leave: seedLeave,
  leaveUsed: seedUsed,
  payroll: seedPayroll,
  payrollMonth: "2026-09",
  lockedMonths: ["2026-08"],
});

export const useHr = create<HrState>()((set, get) => {
  const payrollSaves = new Map<string, Promise<void>>();
  const reload = async (options?: { month?: string; weekStart?: string }) => {
    try {
      await get().loadTenant(options);
    } catch (error) {
      throw error instanceof Error ? error : new Error("Could not reload People data");
    }
  };
  const replaceEmployee = (employee: Employee) =>
    set((state) => ({
      employees: state.employees.some((entry) => entry.id === employee.id)
        ? state.employees.map((entry) => entry.id === employee.id ? employee : entry)
        : [...state.employees, employee],
    }));

  return {
    ...demoState(),

    loadTenant: async (options) => {
      const tenantId = useApp.getState().session?.tenant.id ?? null;
      if (!tenantId) {
        if (get().mode === "api") get().resetToDemo();
        return;
      }
      const tenantChanged = tenantId !== loadedTenantId;
      if (tenantChanged) {
        tenantGeneration += 1;
        loadedTenantId = tenantId;
      }
      const generation = tenantGeneration;
      const request = ++tenantLoadSequence;
      const month = options?.month ?? currentIsoDay().slice(0, 7);
      const weekStart = options?.weekStart ?? (get().mode === "api" ? get().weekStart : mondayOf(currentIsoDay()));
      const monthChanged = get().mode === "api" && get().payrollMonth !== month;
      if (tenantChanged) payrollSaves.clear();
      set({
        mode: "api",
        loaded: false,
        ...(tenantChanged ? { employees: [], leave: [], overrides: {}, payroll: [], roster: {} } : {}),
        ...(!tenantChanged && monthChanged ? { overrides: {}, payroll: [] } : {}),
      });
      try {
        const state = await tenantApi<Pick<HrState, "employees" | "overrides" | "weekStart" | "roster" | "rosterPublishedAt" | "leave" | "leaveUsed" | "payroll" | "lockedMonths">>(
          "hr",
          `?month=${encodeURIComponent(month)}&weekStart=${encodeURIComponent(weekStart)}`,
        );
        if (generation !== tenantGeneration || request !== tenantLoadSequence) return;
        set({ mode: "api", loaded: true, payrollMonth: month, ...state });
      } catch (error) {
        if (generation !== tenantGeneration || request !== tenantLoadSequence) return;
        toast.error(error instanceof Error ? error.message : "Could not load tenant People data");
        throw error;
      }
    },

    resetToDemo: () => {
      tenantGeneration += 1;
      tenantLoadSequence += 1;
      payrollSaves.clear();
      loadedTenantId = useApp.getState().session?.tenant.id ?? null;
      set(demoState());
    },

    createEmployee: async (employee, user) => {
      if (get().mode === "api") {
        const generation = tenantGeneration;
        const created = await tenantApi<Employee>("hr", "/employees", "POST", { employee });
        if (generation === tenantGeneration) {
          replaceEmployee(created);
          set((state) => ({
            roster: {
              ...state.roster,
              [created.id]: Array.from({ length: 7 }, (_, day) => day === 6 ? "O" : created.defaultShift),
            },
          }));
        }
        return created;
      }
      const id = `e${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const n = Math.max(0, ...get().employees.map((entry) => Number(entry.code.replace(/\D/g, "")) || 0)) + 1;
      const created: Employee = {
        ...employee,
        id,
        code: `EMP-${String(n).padStart(4, "0")}`,
        activities: [makeActivity(user, "created", "Employee created")],
      };
      set((state) => ({
        employees: [...state.employees, created],
        roster: { ...state.roster, [created.id]: Array.from({ length: 7 }, (_, day) => day === 6 ? "O" : created.defaultShift) },
      }));
      return created;
    },

    regularise: async (record, by) => {
      const value = { ...record, source: "manual" as const };
      if (get().mode === "api") {
        const generation = tenantGeneration;
        await tenantApi<AttRecord>("hr", `/attendance/${encodeURIComponent(record.empId)}/${record.date}`, "POST", { record: value });
        if (generation === tenantGeneration) await reload({ month: record.date.slice(0, 7), weekStart: get().weekStart });
        return;
      }
      set((state) => ({
        overrides: { ...state.overrides, [`${record.empId}|${record.date}`]: value },
        employees: state.employees.map((employee) => employee.id === record.empId
          ? { ...employee, activities: [makeActivity(by, "updated", `Attendance regularised for ${record.date}: ${record.status.replace(/_/g, " ")}${record.note ? ` — ${record.note}` : ""}`), ...employee.activities] }
          : employee),
      }));
    },

    cycleShift: async (empId, day) => {
      const state = get();
      const row = [...(state.roster[empId] ?? Array(7).fill("O"))] as RosterShift[];
      row[day] = CYCLE[(CYCLE.indexOf(row[day]) + 1) % CYCLE.length];
      const roster = { ...state.roster, [empId]: row };
      if (state.mode === "api") {
        const generation = tenantGeneration;
        set({ roster, rosterPublishedAt: undefined });
        try {
          const saved = await tenantApi<{ roster: Record<string, RosterShift[]>; publishedAt?: string }>(
            "hr", `/roster/${state.weekStart}`, "PUT", { roster },
          );
          if (generation === tenantGeneration) set({ roster: saved.roster, rosterPublishedAt: saved.publishedAt });
        } catch (error) {
          if (generation === tenantGeneration) await reload({ weekStart: state.weekStart });
          throw error;
        }
        return;
      }
      set({ roster, rosterPublishedAt: undefined });
    },

    selectRosterWeek: async (weekStart) => {
      if (get().mode === "api") {
        await reload({ month: get().payrollMonth, weekStart });
      } else {
        set({ weekStart, rosterPublishedAt: undefined });
      }
    },

    publishRoster: async () => {
      const { mode, weekStart } = get();
      if (mode === "api") {
        const generation = tenantGeneration;
        const saved = await tenantApi<{ roster: Record<string, RosterShift[]>; publishedAt?: string }>("hr", `/roster/${weekStart}/publish`, "POST");
        if (generation === tenantGeneration) set({ roster: saved.roster, rosterPublishedAt: saved.publishedAt });
        return;
      }
      set({ rosterPublishedAt: `${TODAY}T${new Date().toTimeString().slice(0, 5)}` });
    },

    copyRosterToNextWeek: async () => {
      const { mode, weekStart } = get();
      if (mode === "api") {
        const generation = tenantGeneration;
        const next = await tenantApi<{ weekStart: string }>("hr", `/roster/${weekStart}/copy-next`, "POST", { roster: get().roster });
        if (generation === tenantGeneration) await reload({ weekStart: next.weekStart });
        return;
      }
      const nextWeek = weekAfter(weekStart);
      set({ weekStart: nextWeek, rosterPublishedAt: undefined });
    },

    selectPayrollMonth: async (month) => {
      if (get().mode === "api") {
        set({ loaded: false, payrollMonth: month, payroll: [], overrides: {} });
        await reload({ month, weekStart: get().weekStart });
      } else {
        set({ payrollMonth: month, payroll: month === "2026-09" ? seedPayroll : [] });
      }
    },

    decideLeave: async (id, status, by, comment) => {
      if (get().mode === "api") {
        const generation = tenantGeneration;
        await tenantApi<LeaveRequest>("hr", `/leave/${encodeURIComponent(id)}/decision`, "POST", { status, comment });
        if (generation === tenantGeneration) await reload();
        return;
      }
      set((state) => {
        const request = state.leave.find((entry) => entry.id === id);
        const used = { ...state.leaveUsed };
        if (request && status === "approved") {
          used[request.empId] = { ...used[request.empId], [request.type]: (used[request.empId]?.[request.type] ?? 0) + request.days };
        }
        return {
          leave: state.leave.map((entry) => entry.id === id ? { ...entry, status, decidedBy: by, comment } : entry),
          leaveUsed: used,
        };
      });
    },

    applyLeave: async (request) => {
      if (get().mode === "api") {
        const generation = tenantGeneration;
        const created = await tenantApi<LeaveRequest>("hr", "/leave", "POST", { request });
        if (generation === tenantGeneration) set((state) => ({ leave: [created, ...state.leave] }));
        return created;
      }
      const n = get().leave.length + 141;
      const row: LeaveRequest = { ...request, id: `lv${Date.now()}`, number: `LV-2026-${String(n + 4).padStart(4, "0")}`, status: "pending", appliedOn: TODAY };
      set((state) => ({ leave: [row, ...state.leave] }));
      return row;
    },

    updatePayroll: async (empId, month, patch) => {
      if (get().mode === "api") {
        const generation = tenantGeneration;
        const current = get().payrollMonth === month
          ? get().payroll.find((entry) => entry.empId === empId) ?? { empId, advance: 0, goodQty: 0, incentive: 0 }
          : { empId, advance: 0, goodQty: 0, incentive: 0 };
        const value = { ...current, ...patch };
        if (generation !== tenantGeneration) return;
        set((state) => ({
          payrollMonth: month,
          payroll: state.payroll.some((entry) => entry.empId === empId)
            ? state.payroll.map((entry) => entry.empId === empId ? value : entry)
            : [...state.payroll, value],
        }));
        const key = `${month}:${empId}`;
        const previous = payrollSaves.get(key) ?? Promise.resolve();
        const saving = previous.catch(() => undefined).then(async () => {
          await tenantApi<PayrollInput>("hr", `/payroll/${month}/${encodeURIComponent(empId)}`, "PUT", {
            advance: value.advance,
            goodQty: value.goodQty,
            incentive: value.incentive,
          });
        });
        payrollSaves.set(key, saving);
        try {
          await saving;
        } catch (error) {
          if (generation === tenantGeneration) await reload({ month });
          throw error;
        } finally {
          if (payrollSaves.get(key) === saving) payrollSaves.delete(key);
        }
        return;
      }
      if (get().payrollMonth !== month) {
        set({ payrollMonth: month, payroll: month === "2026-09" ? seedPayroll : [] });
      }
      set((state) => {
        const exists = state.payroll.some((entry) => entry.empId === empId);
        return {
          payroll: exists
            ? state.payroll.map((entry) => entry.empId === empId ? { ...entry, ...patch } : entry)
            : [...state.payroll, { empId, advance: 0, goodQty: 0, incentive: 0, ...patch }],
        };
      });
    },

    lockMonth: async (month) => {
      if (get().mode === "api") {
        const generation = tenantGeneration;
        await tenantApi<unknown>("hr", `/payroll/${month}/lock`, "POST");
        if (generation !== tenantGeneration) return;
      }
      set((state) => ({ lockedMonths: [...new Set([...state.lockedMonths, month])] }));
    },

    logNote: async (empId, user, text) => {
      if (get().mode === "api") {
        const generation = tenantGeneration;
        await tenantApi<unknown>("hr", `/employees/${encodeURIComponent(empId)}/notes`, "POST", { text });
        if (generation === tenantGeneration) await reload();
        return;
      }
      set((state) => ({
        employees: state.employees.map((employee) => employee.id === empId
          ? { ...employee, activities: [makeActivity(user, "note", text), ...employee.activities] }
          : employee),
      }));
    },

    updateEmployee: async (id, patch, user) => {
      if (get().mode === "api") {
        const generation = tenantGeneration;
        const saved = await tenantApi<Employee>("hr", `/employees/${encodeURIComponent(id)}`, "PUT", { patch });
        if (generation === tenantGeneration) replaceEmployee(saved);
        return;
      }
      set((state) => ({
        employees: state.employees.map((employee) => employee.id === id
          ? { ...employee, ...patch, ...(user ? { activities: [makeActivity(user, "updated", "Employee record updated"), ...employee.activities] } : {}) }
          : employee),
      }));
    },
  };
});

/* ---------------- Selectors ---------------- */

export const empById = (emps: Employee[], id: string) => emps.find((e) => e.id === id);
export const hrToday = () => useHr.getState().mode === "api" ? currentIsoDay() : TODAY;

export function attendanceFor(e: Employee, date: string, overrides: Record<string, AttRecord>): AttRecord | null {
  const manual = overrides[`${e.id}|${date}`];
  if (manual) return manual;
  if (useHr.getState().mode === "api") {
    const leave = useHr.getState().leave.find((entry) => entry.empId === e.id && entry.status === "approved" && entry.from <= date && entry.to >= date);
    return leave ? { empId: e.id, date, status: "leave", source: "manual", otHours: 0, note: `${leave.type} · ${leave.number}` } : null;
  }
  const base = baseAttendance(e, date);
  if (!base || base.status === "weekly_off" || base.status === "holiday") return base;
  // Approved leave wins over generated punches.
  const lv = useHr.getState().leave.find((l) => l.empId === e.id && l.status === "approved" && l.from <= date && l.to >= date);
  return lv ? { empId: e.id, date, status: "leave", source: "manual", otHours: 0, note: `${lv.type} · ${lv.number}` } : base;
}

export const isActive = (e: Employee) => !e.exitOn || e.exitOn > hrToday();

export function daysInMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Month summary used by attendance heatmap and payroll inputs. */
export function monthSummary(e: Employee, month: string, overrides: Record<string, AttRecord>) {
  const [y, m] = month.split("-").map(Number);
  let present = 0, half = 0, absent = 0, leave = 0, off = 0, late = 0, ot = 0, counted = 0;
  for (let d = 1; d <= daysInMonth(month); d++) {
    const r = attendanceFor(e, isoDay(y, m, d), overrides);
    if (!r) continue;
    counted++;
    ot += r.otHours;
    if (r.status === "present") present++;
    else if (r.status === "late") { present++; late++; }
    else if (r.status === "half_day") half++;
    else if (r.status === "absent") absent++;
    else if (r.status === "leave") leave++;
    else if (r.status === "awaited") counted--;
    else off++;
  }
  // Paid days: worked + half days + paid leave + weekly offs / holidays (contract labour: worked days only).
  const paidDays = e.type === "contract" ? present + half * 0.5 : present + half * 0.5 + leave + off;
  return { present, half, absent, leave, off, late, ot, counted, paidDays };
}

export const ATT_TONE: Record<AttStatus, { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" | "progress"; cell: string }> = {
  present: { label: "Present", tone: "success", cell: "bg-success" },
  late: { label: "Late", tone: "warning", cell: "bg-warning" },
  half_day: { label: "Half day", tone: "progress", cell: "bg-progress" },
  absent: { label: "Absent", tone: "danger", cell: "bg-danger" },
  leave: { label: "On leave", tone: "info", cell: "bg-info" },
  weekly_off: { label: "Weekly off", tone: "neutral", cell: "bg-line-strong" },
  holiday: { label: "Holiday", tone: "neutral", cell: "bg-accent-500/60" },
  awaited: { label: "Shift not started", tone: "neutral", cell: "bg-surface-3" },
};

export const EMP_TYPE: Record<EmpType, { label: string; tone: "info" | "warning" | "progress" }> = {
  permanent: { label: "Permanent", tone: "info" },
  contract: { label: "Contract", tone: "warning" },
  trainee: { label: "Trainee", tone: "progress" },
};

export const SKILL_LEVEL = ["—", "Trainee", "Certified", "Trainer"] as const;

export const maskPan = (pan: string) => `${pan.slice(0, 2)}XXXX${pan.slice(-3)}`;
export const maskAccount = (a: string) => `XXXX XXXX ${a.slice(-4)}`;
