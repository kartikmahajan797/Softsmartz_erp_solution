import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { flushAudit, noteRecord } from "./tenant-audit";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { requireFeature, requireTenantUser, type TenantUserIdentity } from "./tenant-guard";

const HR_TABLE = "tenant_hr_records";
const READ_ROLES = ["owner", "manager", "production", "accountant"];
const EDIT_ROLES = ["owner", "manager", "production", "accountant"];
const PAY_ROLES = ["owner", "accountant"];
const ROSTER_ROLES = ["owner", "production"];
const DEPARTMENTS = ["Production", "Quality", "Stores", "Maintenance", "Accounts", "Sales", "Admin"];
const EMP_TYPES = ["permanent", "contract", "trainee"];
const SHIFTS = ["A", "B", "C", "O"];
const LEAVE_TYPES = ["CL", "SL", "EL", "LWP"];
const LEAVE_QUOTA: Record<string, number> = { CL: 8, SL: 7, EL: 15, LWP: 0 };
const ATTENDANCE_STATUSES = ["present", "absent", "half_day", "late", "leave", "weekly_off", "holiday"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, min = 0, max = 500) =>
  typeof value === "string" && value.trim().length >= min && value.length <= max;
const isNonNegative = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const dateIsValid = (value: unknown) => {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const randomId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
const now = () => new Date().toISOString();

type HrRecord = Record<string, unknown> & { id: string };
type Attendance = { empId: string; date: string; status: string; in?: string; out?: string; source: string; otHours: number; note?: string };
type Leave = { id: string; empId: string; type: string; from: string; to: string; days: number; status: string };
type EmployeeRow = Record<string, unknown> & { id: string; code: string; activities: Record<string, unknown>[] };

function assertMonth(month: string) {
  if (!MONTH_RE.test(month)) throw new BadRequestException("Month must use YYYY-MM format");
}

function assertMonday(date: string) {
  if (!dateIsValid(date) || new Date(`${date}T00:00:00Z`).getUTCDay() !== 1) {
    throw new BadRequestException("Roster week must start on a Monday");
  }
}

function fiscalYearStart(date: string) {
  const [year, month] = date.split("-").map(Number);
  return `${month >= 4 ? year : year - 1}-04-01`;
}

function nextFiscalYearStart(date: string) {
  return `${Number(fiscalYearStart(date).slice(0, 4)) + 1}-04-01`;
}

function validateEmployee(record: Record<string, unknown>) {
  if (!isText(record.name, 1, 120) || !isText(record.designation, 1, 120) ||
      !DEPARTMENTS.includes(String(record.department)) || !EMP_TYPES.includes(String(record.type)) ||
      !dateIsValid(record.joinedOn) || !["A", "B", "C"].includes(String(record.defaultShift)) ||
      !["monthly", "daily", "piece_rate"].includes(String(record.payBasis)) ||
      !isText(record.phone ?? "", 0, 30) || !isText(record.nameHi ?? "", 0, 120) ||
      !isText(record.agency ?? "", 0, 120) || !isText(record.operatorId ?? "", 0, 64) ||
      !isText(record.exitOn ?? "", 0, 10) || (record.exitOn && !dateIsValid(record.exitOn)) ||
      !["M", "F"].includes(String(record.gender)) || !isText(record.dob ?? "", 0, 10) ||
      (record.dob && !dateIsValid(record.dob)) || !isText(record.address ?? "", 0, 500) ||
      !isNonNegative(record.payRate) || !isNonNegative(record.labourRate) ||
      !Array.isArray(record.workCentres) || record.workCentres.length > 100 ||
      !record.workCentres.every((id) => isText(id, 1, 64)) ||
      !Array.isArray(record.documents) || record.documents.length !== 0 || !isRecord(record.bank) ||
      !isRecord(record.skills) || Object.entries(record.skills).some(([id, level]) => !isText(id, 1, 64) || ![0, 1, 2, 3].includes(Number(level)))) {
    throw new BadRequestException("Employee details are invalid");
  }
  if (record.type === "contract" && !isText(record.agency, 1, 120)) {
    throw new BadRequestException("Contract employees must have a contractor agency");
  }
  if (record.exitOn && String(record.exitOn) < String(record.joinedOn)) {
    throw new BadRequestException("Exit date cannot be before joining date");
  }
  if (record.operatorId) throw new BadRequestException("Shop-floor terminal operator links are managed separately");
  if (record.dob || record.address) throw new BadRequestException("Date of birth and home address are not collected by this HR service");

  const bank = record.bank;
  const unsupported = [record.uan, record.esic, record.pan, record.aadhaarLast4, bank.name, bank.account, bank.ifsc];
  if (unsupported.some((value) => value !== undefined && value !== null && value !== "")) {
    throw new BadRequestException("Bank and statutory identifiers are not stored by this HR service");
  }
}

function validateAttendance(input: Record<string, unknown>, empId: string, date: string): Attendance {
  if (input.empId !== empId || input.date !== date || !ATTENDANCE_STATUSES.includes(String(input.status)) ||
      !isNonNegative(input.otHours) || Number(input.otHours) > 12 ||
      !isText(input.in ?? "", 0, 5) || !isText(input.out ?? "", 0, 5) ||
      !isText(input.note ?? "", 0, 500)) {
    throw new BadRequestException("Attendance entry is invalid");
  }
  for (const time of [input.in, input.out]) {
    if (time !== undefined && time !== "" && (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
      throw new BadRequestException("Attendance times must use HH:MM format");
    }
  }
  const working = ["present", "late", "half_day"].includes(String(input.status));
  if (working && !input.in) throw new BadRequestException("Working attendance requires an in time");
  if (!working && (input.in || input.out || Number(input.otHours) !== 0)) {
    throw new BadRequestException("Non-working attendance cannot include punches or overtime");
  }
  return {
    empId,
    date,
    status: String(input.status),
    ...(input.in ? { in: String(input.in) } : {}),
    ...(input.out ? { out: String(input.out) } : {}),
    source: "manual",
    otHours: Number(input.otHours),
    ...(input.note ? { note: String(input.note).trim() } : {}),
  };
}

function leaveDays(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

function assertLeave(input: Record<string, unknown>) {
  if (!isText(input.empId, 1, 64) || !LEAVE_TYPES.includes(String(input.type)) ||
      !dateIsValid(input.from) || !dateIsValid(input.to) || String(input.to) < String(input.from) ||
      !isText(input.reason, 4, 500) || input.days !== leaveDays(String(input.from), String(input.to))) {
    throw new BadRequestException("Leave request details are invalid");
  }
}

async function validateWorkCentreRefs(client: PoolClient, tenantId: string, employee: Record<string, unknown>) {
  const ids = [...new Set([
    ...(employee.workCentres as string[]),
    ...Object.keys(employee.skills as Record<string, unknown>),
  ])];
  if (!ids.length) return;
  const result = await client.query(
    `SELECT id FROM tenant_manufacturing_records WHERE tenant_id = $1 AND kind = 'work_centre' AND id = ANY($2::text[])`,
    [tenantId, ids],
  );
  if (result.rowCount !== ids.length) {
    throw new BadRequestException("Each assigned work centre must exist in this tenant's manufacturing records");
  }
}

async function saveRow(
  client: PoolClient,
  user: TenantUserIdentity,
  kind: string,
  id: string,
  number: string,
  payload: Record<string, unknown>,
) {
  const old = await client.query(`SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = $2 AND id = $3`, [user.tenantId, kind, id]);
  noteRecord(user, "People", kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), number, old.rows[0]?.payload, payload as Record<string, unknown>, { hideValues: true });
  await client.query(
    `INSERT INTO ${HR_TABLE} (tenant_id, kind, id, number, payload, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (tenant_id, kind, id)
     DO UPDATE SET number = EXCLUDED.number, payload = EXCLUDED.payload, updated_at = now()`,
    [user.tenantId, kind, id, number, JSON.stringify(payload), user.userId],
  );
}

async function getEmployee(client: PoolClient, tenantId: string, id: string, lock = false): Promise<EmployeeRow | undefined> {
  const result = await client.query(
    `SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'employee' AND id = $2${lock ? " FOR UPDATE" : ""}`,
    [tenantId, id],
  );
  return result.rows[0]?.payload as EmployeeRow | undefined;
}

async function getRoster(client: PoolClient, tenantId: string, weekStart: string, lock = false) {
  const result = await client.query(
    `SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'roster' AND id = $2${lock ? " FOR UPDATE" : ""}`,
    [tenantId, weekStart],
  );
  return result.rows[0]?.payload as { weekStart: string; roster: Record<string, string[]>; publishedAt?: string } | undefined;
}

async function usedLeave(client: PoolClient, tenantId: string, empId: string, type: string, from: string) {
  const start = fiscalYearStart(from);
  const result = await client.query(
    `SELECT payload FROM ${HR_TABLE}
     WHERE tenant_id = $1 AND kind = 'leave' AND payload->>'empId' = $2
       AND payload->>'type' = $3 AND payload->>'status' = 'approved'
       AND payload->>'from' >= $4 AND payload->>'from' < $5`,
    [tenantId, empId, type, start, nextFiscalYearStart(from)],
  );
  return result.rows.reduce((total, row) => total + Number((row.payload as Leave).days), 0);
}

@Controller("v1/tenant/hr")
export class TenantHrController {
  constructor(private readonly database: Database) {}

  private async authorize(request: RequestWithCookies, roles?: string[]) {
    const user = await requireTenantUser(this.database, request);
    requireFeature(user, "core.erp");
    requireFeature(user, "hr.people");
    if (!(roles ?? READ_ROLES).includes(user.role)) {
      throw new ForbiddenException(roles ? "Your role cannot change these People records" : "Your role cannot access People records");
    }
    if (roles && ["suspended", "offboarding"].includes(user.tenantStatus)) {
      throw new ForbiddenException("This workspace is read-only");
    }
    return user;
  }

  @Get()
  async state(@Req() request: RequestWithCookies, @Query("month") monthParam?: string, @Query("weekStart") weekParam?: string) {
    const user = await this.authorize(request);
    const month = monthParam ?? today().slice(0, 7);
    assertMonth(month);
    const todayDate = today();
    const weekStart = weekParam ?? addDays(todayDate, -((new Date(`${todayDate}T00:00:00Z`).getUTCDay() + 6) % 7));
    assertMonday(weekStart);
    const nextMonth = (() => {
      const [year, value] = month.split("-").map(Number);
      return value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, "0")}`;
    })();
    const [employees, attendance, leave, rosterRow, payroll, locks] = await Promise.all([
      this.database.pool.query(`SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'employee' ORDER BY created_at`, [user.tenantId]),
      this.database.pool.query(
        `SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'attendance'
         AND payload->>'date' >= $2 AND payload->>'date' < $3`,
        [user.tenantId, `${month}-01`, `${nextMonth}-01`],
      ),
      this.database.pool.query(`SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'leave' ORDER BY created_at DESC`, [user.tenantId]),
      this.database.pool.query(`SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'roster' AND id = $2`, [user.tenantId, weekStart]),
      this.database.pool.query(
        `SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'payroll' AND payload->>'month' = $2`,
        [user.tenantId, month],
      ),
      this.database.pool.query(`SELECT payload->>'month' AS month FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'payroll_lock'`, [user.tenantId]),
    ]);
    const leaveRows = leave.rows.map((row) => row.payload as Leave);
    const employeeRows = employees.rows.map((row) => row.payload as EmployeeRow);
    const canSeeCost = PAY_ROLES.includes(user.role);
    const safeEmployees = employeeRows.map((employee) => canSeeCost ? employee : { ...employee, payRate: 0, labourRate: 0 });
    const leaveUsed: Record<string, Record<string, number>> = {};
    const leaveYearStart = fiscalYearStart(todayDate);
    const leaveYearEnd = nextFiscalYearStart(todayDate);
    for (const entry of leaveRows) {
      if (entry.status !== "approved" || entry.from < leaveYearStart || entry.from >= leaveYearEnd) continue;
      leaveUsed[entry.empId] ??= {};
      leaveUsed[entry.empId][entry.type] = (leaveUsed[entry.empId][entry.type] ?? 0) + entry.days;
    }
    const storedRoster = rosterRow.rows[0]?.payload as { roster?: Record<string, string[]>; publishedAt?: string } | undefined;
    const roster: Record<string, string[]> = { ...(storedRoster?.roster ?? {}) };
    for (const employee of employeeRows) {
      if (!employee.exitOn && !roster[employee.id]) {
        roster[employee.id] = Array.from({ length: 7 }, (_, day) => day === 6 ? "O" : String(employee.defaultShift ?? "A"));
      }
    }
    const safePayroll = payroll.rows.map((row) => {
      const value = row.payload as Record<string, unknown>;
      return canSeeCost ? value : { ...value, advance: 0, incentive: 0 };
    });
    return {
      employees: safeEmployees,
      overrides: Object.fromEntries(attendance.rows.map((row) => {
        const value = row.payload as Attendance;
        return [`${value.empId}|${value.date}`, value];
      })),
      weekStart,
      roster,
      rosterPublishedAt: storedRoster?.publishedAt,
      leave: leaveRows,
      leaveUsed,
      payroll: safePayroll,
      lockedMonths: locks.rows.map((row) => String(row.month)),
    };
  }

  @Post("employees")
  async createEmployee(@Req() request: RequestWithCookies, @Body() body: { employee?: unknown }) {
    const user = await this.authorize(request, EDIT_ROLES);
    if (!isRecord(body?.employee)) throw new BadRequestException("Employee details are required");
    const employee = { ...body.employee };
    const allowed = new Set(["name", "nameHi", "department", "designation", "type", "agency", "joinedOn", "exitOn", "phone", "gender", "dob", "address", "uan", "esic", "pan", "aadhaarLast4", "bank", "payBasis", "payRate", "labourRate", "defaultShift", "workCentres", "skills", "documents", "operatorId"]);
    if (Object.keys(employee).some((key) => !allowed.has(key))) throw new BadRequestException("Unsupported employee field");
    if (JSON.stringify(employee).length > 100_000) throw new BadRequestException("Employee record is too large");
    validateEmployee(employee);
    if (!PAY_ROLES.includes(user.role) && (Number(employee.payRate) !== 0 || Number(employee.labourRate) !== 0)) {
      throw new ForbiddenException("Only the owner or accountant can set employee pay and labour rates");
    }
    if (!["owner", "production"].includes(user.role) &&
        ((employee.workCentres as unknown[]).length > 0 || Object.keys(employee.skills as Record<string, unknown>).length > 0 || employee.operatorId)) {
      throw new ForbiddenException("Only the owner or production head can assign operator skills");
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      if ((employee.workCentres as string[]).length || Object.keys(employee.skills as Record<string, unknown>).length) {
        requireFeature(user, "mfg.bom");
        await validateWorkCentreRefs(client, user.tenantId, employee);
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:employee-code`]);
      const latest = await client.query(
        `SELECT COALESCE(MAX((substring(payload->>'code' from 'EMP-([0-9]+)'))::int), 0) AS n
         FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'employee' AND payload->>'code' ~ '^EMP-[0-9]+$'`,
        [user.tenantId],
      );
      const id = randomId("e");
      const code = `EMP-${String(Number(latest.rows[0].n) + 1).padStart(4, "0")}`;
      const created: EmployeeRow = {
        ...employee,
        id,
        code,
        activities: [{ id: randomId("act"), at: now(), user: user.name, kind: "created", text: "Employee created" }],
      };
      await saveRow(client, user, "employee", id, code, created);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return created;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Put("employees/:id")
  async updateEmployee(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { patch?: unknown }) {
    const user = await this.authorize(request, EDIT_ROLES);
    if (!isRecord(body?.patch)) throw new BadRequestException("Employee changes are required");
    const allowed = new Set(["name", "nameHi", "department", "designation", "type", "agency", "joinedOn", "exitOn", "phone", "gender", "dob", "address", "payBasis", "payRate", "labourRate", "defaultShift", "workCentres", "skills", "operatorId"]);
    if (Object.keys(body.patch).some((key) => !allowed.has(key))) throw new BadRequestException("Unsupported employee field");
    if (JSON.stringify(body.patch).length > 10_000) throw new BadRequestException("Employee changes are too large");
    if (Object.keys(body.patch).some((key) => ["payBasis", "payRate", "labourRate"].includes(key)) && !PAY_ROLES.includes(user.role)) {
      throw new ForbiddenException("Only the owner or accountant can change pay and labour rates");
    }
    if (Object.keys(body.patch).some((key) => ["workCentres", "skills", "operatorId"].includes(key)) && !["owner", "production"].includes(user.role)) {
      throw new ForbiddenException("Only the owner or production head can change operator skills");
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const current = await getEmployee(client, user.tenantId, id, true);
      if (!current) throw new NotFoundException("Employee not found");
      const updated = { ...current, ...body.patch };
      validateEmployee(updated);
      if (Object.keys(body.patch).some((key) => key === "skills" || key === "workCentres")) {
        requireFeature(user, "mfg.bom");
        await validateWorkCentreRefs(client, user.tenantId, updated);
      }
      updated.activities = [{
        id: randomId("act"),
        at: now(),
        user: user.name,
        kind: "updated",
        text: "Employee record updated",
      }, ...(current.activities ?? [])].slice(0, 200);
      await saveRow(client, user, "employee", id, String(updated.code), updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return PAY_ROLES.includes(user.role) ? updated : { ...updated, payRate: 0, labourRate: 0 };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("employees/:id/notes")
  async addEmployeeNote(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { text?: unknown }) {
    const user = await this.authorize(request, EDIT_ROLES);
    if (!isText(body?.text, 1, 500)) throw new BadRequestException("Note text is required");
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const current = await getEmployee(client, user.tenantId, id, true);
      if (!current) throw new NotFoundException("Employee not found");
      const updated = {
        ...current,
        activities: [{ id: randomId("act"), at: now(), user: user.name, kind: "note", text: String(body.text).trim() }, ...(current.activities ?? [])].slice(0, 200),
      };
      await saveRow(client, user, "employee", id, String(updated.code), updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return { ok: true };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("attendance/:empId/:date")
  async regularise(
    @Req() request: RequestWithCookies,
    @Param("empId") empId: string,
    @Param("date") date: string,
    @Body() body: { record?: unknown },
  ) {
    const user = await this.authorize(request, EDIT_ROLES);
    if (!dateIsValid(date) || date > today() || !isRecord(body?.record)) throw new BadRequestException("Attendance date or record is invalid");
    const record = validateAttendance(body.record, empId, date);
    if (record.note && record.note.length < 5) throw new BadRequestException("Give a reason of at least five characters");
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const employee = await getEmployee(client, user.tenantId, empId, true);
      if (!employee) throw new NotFoundException("Employee not found");
      if (date < String(employee.joinedOn) || (employee.exitOn && date > String(employee.exitOn))) {
        throw new BadRequestException("Attendance date is outside the employee's service period");
      }
      const id = `att_${empId}_${date}`;
      await saveRow(client, user, "attendance", id, id, record);
      employee.activities = [{
        id: randomId("act"),
        at: now(),
        user: user.name,
        kind: "updated",
        text: `Attendance regularised for ${date}: ${record.status}${record.note ? ` — ${record.note}` : ""}`,
      }, ...(employee.activities ?? [])].slice(0, 200);
      await saveRow(client, user, "employee", empId, String(employee.code), employee);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return record;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Put("roster/:weekStart")
  async saveRoster(
    @Req() request: RequestWithCookies,
    @Param("weekStart") weekStart: string,
    @Body() body: { roster?: unknown },
  ) {
    const user = await this.authorize(request, ROSTER_ROLES);
    assertMonday(weekStart);
    if (!isRecord(body?.roster)) throw new BadRequestException("Roster is required");
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:roster:${weekStart}`]);
      await getRoster(client, user.tenantId, weekStart, true);
      const employees = await client.query(`SELECT id, payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'employee'`, [user.tenantId]);
      const employeeIds = new Set(employees.rows.map((row) => String(row.id)));
      const roster: Record<string, string[]> = {};
      for (const [empId, shifts] of Object.entries(body.roster)) {
        if (!employeeIds.has(empId) || !Array.isArray(shifts) || shifts.length !== 7 || shifts.some((shift) => !SHIFTS.includes(String(shift)))) {
          throw new BadRequestException("Roster must contain seven valid shifts for each tenant employee");
        }
        roster[empId] = shifts.map(String);
      }
      for (const employee of employees.rows) {
        const payload = employee.payload as Record<string, unknown>;
        if (!payload.exitOn && !roster[String(employee.id)]) {
          roster[String(employee.id)] = Array.from({ length: 7 }, (_, day) => day === 6 ? "O" : String(payload.defaultShift ?? "A"));
        }
      }
      const value = { weekStart, roster };
      await saveRow(client, user, "roster", weekStart, weekStart, value);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("roster/:weekStart/publish")
  async publishRoster(@Req() request: RequestWithCookies, @Param("weekStart") weekStart: string) {
    const user = await this.authorize(request, ROSTER_ROLES);
    assertMonday(weekStart);
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:roster:${weekStart}`]);
      const current = await getRoster(client, user.tenantId, weekStart, true);
      let roster = current?.roster;
      roster = { ...(roster ?? {}) };
      const employees = await client.query(
        `SELECT id, payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'employee'`,
        [user.tenantId],
      );
      for (const row of employees.rows) {
        const payload = row.payload as Record<string, unknown>;
        if (!payload.exitOn && !roster[String(row.id)]) {
          roster[String(row.id)] = Array.from({ length: 7 }, (_, day) => day === 6 ? "O" : String(payload.defaultShift ?? "A"));
        }
      }
      const value = { weekStart, roster, publishedAt: now() };
      await saveRow(client, user, "roster", weekStart, weekStart, value);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("roster/:weekStart/copy-next")
  async copyRoster(@Req() request: RequestWithCookies, @Param("weekStart") weekStart: string, @Body() body: { roster?: unknown }) {
    const user = await this.authorize(request, ROSTER_ROLES);
    assertMonday(weekStart);
    const nextWeek = addDays(weekStart, 7);
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:roster:${nextWeek}`]);
      const current = await getRoster(client, user.tenantId, weekStart);
      const sourceRoster = { ...(current?.roster ?? (isRecord(body?.roster) ? body.roster as Record<string, string[]> : {})) };
      const existing = await getRoster(client, user.tenantId, nextWeek, true);
      if (existing) throw new ConflictException("The next week's roster already exists");
      const employees = await client.query(`SELECT id, payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'employee'`, [user.tenantId]);
      const employeeIds = new Set(employees.rows.map((row) => String(row.id)));
      for (const row of employees.rows) {
        const payload = row.payload as Record<string, unknown>;
        if (!payload.exitOn && !sourceRoster[String(row.id)]) {
          sourceRoster[String(row.id)] = Array.from({ length: 7 }, (_, day) => day === 6 ? "O" : String(payload.defaultShift ?? "A"));
        }
      }
      for (const [empId, shifts] of Object.entries(sourceRoster)) {
        if (!employeeIds.has(empId) || !Array.isArray(shifts) || shifts.length !== 7 || shifts.some((shift) => !SHIFTS.includes(String(shift)))) {
          throw new BadRequestException("Roster must contain seven valid shifts for each tenant employee");
        }
      }
      const next = { weekStart: nextWeek, roster: sourceRoster };
      await saveRow(client, user, "roster", nextWeek, nextWeek, next);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return next;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("leave")
  async applyLeave(@Req() request: RequestWithCookies, @Body() body: { request?: unknown }) {
    const user = await this.authorize(request, EDIT_ROLES);
    if (!isRecord(body?.request)) throw new BadRequestException("Leave request is required");
    assertLeave(body.request);
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:leave:${body.request.empId}:${fiscalYearStart(String(body.request.from))}`]);
      const employee = await getEmployee(client, user.tenantId, String(body.request.empId));
      if (!employee) throw new NotFoundException("Employee not found");
      if (String(body.request.from) < String(employee.joinedOn) ||
          (employee.exitOn && String(body.request.to) > String(employee.exitOn))) {
        throw new BadRequestException("Leave dates must fall within the employee's service period");
      }
      const overlap = await client.query(
        `SELECT 1 FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'leave'
         AND payload->>'empId' = $2 AND payload->>'status' <> 'rejected'
         AND payload->>'from' <= $3 AND payload->>'to' >= $4 LIMIT 1`,
        [user.tenantId, body.request.empId, body.request.to, body.request.from],
      );
      if (overlap.rowCount) throw new ConflictException("This employee already has a leave request in the selected period");
      const id = randomId("lv");
      const prefix = `LV-${fiscalYearStart(String(body.request.from)).slice(2, 4)}-${String(Number(fiscalYearStart(String(body.request.from)).slice(0, 4)) + 1).slice(-2)}-`;
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:leave:${prefix}`]);
      const latest = await client.query(
        `SELECT COALESCE(MAX((substring(number from $3))::int), 0) AS n FROM ${HR_TABLE}
         WHERE tenant_id = $1 AND kind = 'leave' AND number LIKE $2`,
        [user.tenantId, `${prefix}%`, `^${prefix}(\\d+)$`],
      );
      const row = {
        empId: String(body.request.empId),
        type: String(body.request.type),
        from: String(body.request.from),
        to: String(body.request.to),
        days: Number(body.request.days),
        reason: String(body.request.reason).trim(),
        id,
        number: `${prefix}${String(Number(latest.rows[0].n) + 1).padStart(4, "0")}`,
        appliedOn: today(),
        status: "pending",
        appliedBy: user.name,
      };
      await saveRow(client, user, "leave", id, String(row.number), row);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return row;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("leave/:id/decision")
  async decideLeave(
    @Req() request: RequestWithCookies,
    @Param("id") id: string,
    @Body() body: { status?: unknown; comment?: unknown },
  ) {
    const user = await this.authorize(request, EDIT_ROLES);
    if (!["approved", "rejected"].includes(String(body?.status)) || !isText(body?.comment ?? "", 0, 500)) {
      throw new BadRequestException("Leave decision is invalid");
    }
    if (body.status === "rejected" && !isText(body.comment, 1, 500)) {
      throw new BadRequestException("A comment is required when rejecting leave");
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:leave:${id}`]);
      const result = await client.query(
        `SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'leave' AND id = $2 FOR UPDATE`,
        [user.tenantId, id],
      );
      const current = result.rows[0]?.payload as (Leave & Record<string, unknown>) | undefined;
      if (!current) throw new NotFoundException("Leave request not found");
      if (current.status !== "pending") throw new ConflictException("This leave request has already been decided");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `${HR_TABLE}:${user.tenantId}:leave:${current.empId}:${fiscalYearStart(current.from)}`,
      ]);
      if (body.status === "approved" && current.type !== "LWP") {
        const used = await usedLeave(client, user.tenantId, current.empId, current.type, current.from);
        if (used + current.days > LEAVE_QUOTA[current.type]) {
          throw new ConflictException(`Insufficient ${current.type} leave balance`);
        }
      }
      const updated = {
        ...current,
        status: body.status,
        decidedBy: user.name,
        ...(body.comment ? { comment: String(body.comment).trim() } : {}),
      };
      await saveRow(client, user, "leave", id, String(current.number ?? id), updated);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return updated;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Put("payroll/:month/:empId")
  async savePayroll(
    @Req() request: RequestWithCookies,
    @Param("month") month: string,
    @Param("empId") empId: string,
    @Body() body: { advance?: unknown; goodQty?: unknown; incentive?: unknown },
  ) {
    const user = await this.authorize(request, PAY_ROLES);
    assertMonth(month);
    if (!isNonNegative(body?.advance) || !isNonNegative(body?.goodQty) || !isNonNegative(body?.incentive)) {
      throw new BadRequestException("Payroll values must be non-negative numbers");
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:payroll:${month}`]);
      const employee = await getEmployee(client, user.tenantId, empId);
      if (!employee) throw new NotFoundException("Employee not found");
      const locked = await client.query(`SELECT 1 FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'payroll_lock' AND id = $2`, [user.tenantId, month]);
      if (locked.rowCount) throw new ConflictException("Payroll inputs for this month are locked");
      const id = `${month}_${empId}`;
      const value = { id, empId, month, advance: body.advance, goodQty: body.goodQty, incentive: body.incentive };
      await saveRow(client, user, "payroll", id, id, value);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @Post("payroll/:month/lock")
  async lockPayroll(@Req() request: RequestWithCookies, @Param("month") month: string) {
    const user = await this.authorize(request, PAY_ROLES);
    assertMonth(month);
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${HR_TABLE}:${user.tenantId}:payroll:${month}`]);
      const existing = await client.query(
        `SELECT payload FROM ${HR_TABLE} WHERE tenant_id = $1 AND kind = 'payroll_lock' AND id = $2 FOR UPDATE`,
        [user.tenantId, month],
      );
      if (existing.rowCount) throw new ConflictException("Payroll month is already locked");
      const value = { month, lockedAt: now(), lockedBy: user.name };
      await saveRow(client, user, "payroll_lock", month, month, value);
      await flushAudit(client, user);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
