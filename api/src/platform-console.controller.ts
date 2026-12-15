import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { AuthService, type PlatformIdentity } from "./auth.service";
import { Database } from "./database";
import { requireSuperAdmin, type RequestWithCookies } from "./platform-guard";
import { TENANT_USER_COLUMNS } from "./platform-users.controller";
import { FEATURE_KEYS, loadPlans, PLAN_KEYS, type PlanKey } from "./entitlements";

/*
 * Super-admin console API. Every screen of the platform console reads from GET /v1/platform/state
 * and writes through the endpoints below; there is no client-side seed data.
 */

const STAGES = ["signed", "provisioning", "configuring", "data_migration", "training", "live", "churned"];
const STATUSES = ["trial", "active", "past_due", "suspended", "offboarding"];
const PLANS: string[] = PLAN_KEYS;
const INVOICE_STATUSES = ["paid", "due", "overdue", "draft", "void"];
const STAFF_ROLES = ["super_admin", "onboarding", "support", "billing"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z?$/;

const newId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
/** Local wall-clock time "YYYY-MM-DDTHH:mm:ss" (matches what the console sends). */
const nowIso = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
};
const isStr = (v: unknown, max = 500): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

function financialYear(date = new Date()) {
  const y = date.getFullYear() % 100;
  const start = date.getMonth() >= 3 ? y : y - 1;
  return `${String(start).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

async function audit(db: PoolClient | Database["pool"], staffId: string | null, action: string, detail: string, tenantId?: string | null) {
  await db.query(
    "INSERT INTO platform_audit (staff_id, tenant_id, action, detail) VALUES ($1, $2, $3, $4)",
    [staffId, tenantId ?? null, action, detail],
  );
}

/** Validate a partial tenant update; only fields the console is allowed to change pass through. */
function tenantPatch(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new BadRequestException("patch must be an object");
  const p = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(p)) {
    switch (key) {
      case "notes":
        if (typeof value !== "string" || value.length > 5000) throw new BadRequestException("Invalid notes");
        out.notes = value;
        break;
      case "stage":
        if (!STAGES.includes(String(value))) throw new BadRequestException("Invalid stage");
        out.stage = value;
        break;
      case "status":
        if (!STATUSES.includes(String(value))) throw new BadRequestException("Invalid status");
        out.status = value;
        break;
      case "plan":
        if (!PLANS.includes(String(value))) throw new BadRequestException("Invalid plan");
        out.plan = value;
        break;
      case "cycle":
        if (value !== "monthly" && value !== "annual") throw new BadRequestException("Invalid billing cycle");
        out.cycle = value;
        break;
      case "inviteStatus":
        if (!["pending", "accepted", "expired"].includes(String(value))) throw new BadRequestException("Invalid invite status");
        out.inviteStatus = value;
        break;
      case "wentLiveOn":
      case "goLiveTarget":
        if (value !== undefined && value !== null && !(typeof value === "string" && DATE_RE.test(value))) throw new BadRequestException(`Invalid ${key}`);
        out[key] = value ?? undefined;
        break;
      case "onboardingManager":
        if (!isStr(value, 120)) throw new BadRequestException("Invalid onboarding manager");
        out.onboardingManager = value.trim();
        break;
      case "checklist":
        if (
          !Array.isArray(value) ||
          !value.every((c) => c && typeof c === "object" && typeof c.key === "string" && typeof c.label === "string" && typeof c.done === "boolean")
        ) throw new BadRequestException("Invalid checklist");
        out.checklist = value.map((c) => ({ key: c.key, label: c.label, done: c.done }));
        break;
      case "overrides":
        if (
          typeof value !== "object" || value === null || Array.isArray(value) ||
          !Object.values(value).every((v) => typeof v === "boolean")
        ) throw new BadRequestException("Invalid feature overrides");
        out.overrides = value;
        break;
      default:
        throw new BadRequestException(`Field "${key}" cannot be changed`);
    }
  }
  return out;
}

@Controller("v1/platform")
export class PlatformConsoleController {
  constructor(
    private readonly auth: AuthService,
    private readonly database: Database,
  ) {}

  /* ---------------- Read ---------------- */

  @Get("state")
  async state(@Req() request: RequestWithCookies) {
    const me = await requireSuperAdmin(this.auth, request);
    const pool = this.database.pool;
    const [tenants, invoices, grants, sessions, staff, auditRows, health, tenantUsers, plans] = await Promise.all([
      pool.query("SELECT payload FROM platform_tenants ORDER BY created_at DESC"),
      pool.query("SELECT payload FROM platform_invoices ORDER BY created_at DESC"),
      pool.query("SELECT payload FROM platform_support_grants ORDER BY created_at DESC"),
      pool.query("SELECT payload FROM platform_support_sessions ORDER BY created_at DESC"),
      this.listStaff(),
      pool.query(
        `SELECT a.id, a.at, COALESCE(s.name, 'System') AS staff, a.action, a.detail, a.tenant_id AS "tenantId"
         FROM platform_audit a LEFT JOIN platform_staff s ON s.id = a.staff_id
         ORDER BY a.at DESC LIMIT 500`,
      ),
      this.health(),
      pool.query(`SELECT ${TENANT_USER_COLUMNS} FROM tenant_users u ORDER BY u.created_at`),
      loadPlans(pool),
    ]);
    const roleLabel: Record<string, string> = {
      owner: "Owner / Admin", manager: "Plant manager", production: "Production head", store: "Store keeper", accountant: "Accountant", sales: "Sales & purchase",
    };
    const now = Date.now();
    return {
      me,
      plans,
      // Tenant user lists and user counts come from tenant_users.
      tenants: tenants.rows.map((r) => {
        const t = r.payload;
        const users = tenantUsers.rows.filter((u) => u.tenantId === t.id && u.status !== "disabled");
        return {
          ...t,
          users: users.map((u) => ({ name: u.name, email: u.email, role: roleLabel[u.role] ?? u.role, lastActive: u.lastLogin, twoFactor: false })),
          usage: { ...t.usage, users: users.length },
          inviteStatus: t.inviteStatus === "pending" && users.some((u) => u.role === "owner" && u.status === "active") ? "accepted" : t.inviteStatus,
        };
      }),
      tenantUsers: tenantUsers.rows,
      invoices: invoices.rows.map((r) => r.payload),
      // Grants past their window read as expired.
      grants: grants.rows.map((r) => {
        const g = r.payload;
        return g.status === "active" && Date.parse(g.until) < now ? { ...g, status: "expired" } : g;
      }),
      sessions: sessions.rows.map((r) => r.payload),
      staff,
      audit: auditRows.rows.map((r) => ({ ...r, id: String(r.id), at: new Date(r.at).toISOString(), tenantId: r.tenantId ?? undefined })),
      health,
    };
  }

  @Get("health")
  async healthEndpoint(@Req() request: RequestWithCookies) {
    await requireSuperAdmin(this.auth, request);
    return this.health();
  }

  /* ---------------- Tenants ---------------- */

  @Patch("tenants/:id")
  async updateTenant(
    @Req() request: RequestWithCookies,
    @Param("id") id: string,
    @Body() body: { patch?: unknown; action?: unknown; detail?: unknown },
  ) {
    const me = await requireSuperAdmin(this.auth, request);
    const patch = tenantPatch(body.patch);
    if (!Object.keys(patch).length) throw new BadRequestException("Nothing to update");
    const action = isStr(body.action, 80) ? body.action : "tenant.update";
    const detail = isStr(body.detail, 1000) ? body.detail : `Updated ${Object.keys(patch).join(", ")}`;

    return this.tx(async (client) => {
      const current = await client.query("SELECT payload FROM platform_tenants WHERE id = $1 FOR UPDATE", [id]);
      if (!current.rowCount) throw new NotFoundException("Tenant not found");
      const prev = current.rows[0].payload;
      const next = { ...prev, ...patch };
      if (patch.stage === "live") {
        next.wentLiveOn = prev.wentLiveOn ?? nowIso().slice(0, 10);
        if (prev.status === "trial" && patch.status === undefined) next.status = "active";
      }
      await client.query("UPDATE platform_tenants SET payload = $2::jsonb, updated_at = now() WHERE id = $1", [id, JSON.stringify(next)]);
      await audit(client, me.id, action, detail, id);
      return next;
    });
  }

  /* ---------------- Plans ---------------- */

  @Patch("plans/:key")
  async updatePlan(@Req() request: RequestWithCookies, @Param("key") key: string, @Body() body: { monthly?: unknown; features?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    if (!PLANS.includes(key)) throw new NotFoundException("Plan not found");
    const current = (await loadPlans(this.database.pool))[key as PlanKey];
    const monthly = body.monthly === undefined ? current.monthly : body.monthly;
    if (typeof monthly !== "number" || !Number.isInteger(monthly) || monthly <= 0) throw new BadRequestException("Invalid monthly price");
    const features = body.features === undefined ? current.features : body.features;
    if (!Array.isArray(features) || !features.every((f) => typeof f === "string" && FEATURE_KEYS.includes(f))) {
      throw new BadRequestException("Invalid features");
    }
    const unique = FEATURE_KEYS.filter((f) => features.includes(f));
    return this.tx(async (client) => {
      await client.query(
        `INSERT INTO platform_plans (key, monthly, features, updated_at) VALUES ($1, $2, $3::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET monthly = EXCLUDED.monthly, features = EXCLUDED.features, updated_at = now()`,
        [key, monthly, JSON.stringify(unique)],
      );
      await audit(client, me.id, "plan.update", `Updated ${key} plan · ${monthly} / month · ${unique.length} included modules`);
      return { key, monthly, features: unique };
    });
  }

  /* ---------------- Audit ---------------- */

  @Post("audit")
  @HttpCode(201)
  async log(@Req() request: RequestWithCookies, @Body() body: { action?: unknown; detail?: unknown; tenantId?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    if (!isStr(body.action, 80) || !/^[a-z_]+(\.[a-z_]+)+$/.test(body.action)) throw new BadRequestException("Invalid action");
    if (!isStr(body.detail, 1000)) throw new BadRequestException("Invalid detail");
    const tenantId = typeof body.tenantId === "string" && body.tenantId ? body.tenantId : null;
    await audit(this.database.pool, me.id, body.action, body.detail, tenantId);
    return { ok: true };
  }

  /* ---------------- Billing ---------------- */

  @Post("invoices")
  async createInvoice(@Req() request: RequestWithCookies, @Body() body: Record<string, unknown>) {
    const me = await requireSuperAdmin(this.auth, request);
    const { tenantId, date, dueDate, period, description, amount, gst, status } = body;
    if (!isStr(tenantId, 64)) throw new BadRequestException("Tenant is required");
    if (typeof date !== "string" || !DATE_RE.test(date) || typeof dueDate !== "string" || !DATE_RE.test(dueDate)) throw new BadRequestException("Invalid dates");
    if (!isStr(period, 40) || !isStr(description, 300)) throw new BadRequestException("Period and description are required");
    if (typeof amount !== "number" || !(amount > 0) || typeof gst !== "number" || gst < 0) throw new BadRequestException("Invalid amount");
    if (status !== "draft" && status !== "due") throw new BadRequestException("New invoices must be draft or due");
    return this.tx((client) => this.insertInvoice(client, me, { tenantId, date, dueDate, period, description, amount, gst, status }));
  }

  @Patch("invoices/:id")
  async updateInvoice(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { status?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    if (!INVOICE_STATUSES.includes(String(body.status))) throw new BadRequestException("Invalid status");
    const status = String(body.status);
    return this.tx(async (client) => {
      const current = await client.query("SELECT payload FROM platform_invoices WHERE id = $1 FOR UPDATE", [id]);
      if (!current.rowCount) throw new NotFoundException("Invoice not found");
      const prev = current.rows[0].payload;
      const next = { ...prev, status, paidOn: status === "paid" ? nowIso().slice(0, 10) : prev.paidOn };
      await client.query("UPDATE platform_invoices SET payload = $2::jsonb, updated_at = now() WHERE id = $1", [id, JSON.stringify(next)]);
      await audit(client, me.id, `billing.${status}`, `${prev.number} → ${status}`, prev.tenantId);
      return next;
    });
  }

  /* ---------------- Support access ---------------- */

  @Post("grants")
  async requestGrant(@Req() request: RequestWithCookies, @Body() body: Record<string, unknown>) {
    const me = await requireSuperAdmin(this.auth, request);
    const { tenantId, scope, reason, from, until } = body;
    if (!isStr(tenantId, 64)) throw new BadRequestException("Tenant is required");
    if (scope !== "read_only" && scope !== "configure") throw new BadRequestException("Invalid scope");
    if (!isStr(reason, 500)) throw new BadRequestException("A reason is required");
    if (typeof from !== "string" || !DATETIME_RE.test(from) || typeof until !== "string" || !DATETIME_RE.test(until) || until <= from) {
      throw new BadRequestException("Invalid access window");
    }
    return this.tx(async (client) => {
      await this.assertTenant(client, tenantId);
      const grant = { id: newId("g"), tenantId, grantedBy: "", scope, reason: reason.trim(), from, until, status: "requested", requestedBy: me.name };
      await client.query("INSERT INTO platform_support_grants (id, tenant_id, payload) VALUES ($1, $2, $3::jsonb)", [grant.id, tenantId, JSON.stringify(grant)]);
      await audit(client, me.id, "support.grant.request", `Requested ${scope === "read_only" ? "read-only" : "configure"} access: ${grant.reason}`, tenantId);
      return grant;
    });
  }

  @Patch("grants/:id")
  async updateGrant(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { status?: unknown; from?: unknown; until?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    return this.tx(async (client) => {
      const current = await client.query("SELECT payload FROM platform_support_grants WHERE id = $1 FOR UPDATE", [id]);
      if (!current.rowCount) throw new NotFoundException("Grant not found");
      const prev = current.rows[0].payload;
      const next = { ...prev };
      if (typeof body.from === "string" && DATETIME_RE.test(body.from)) next.from = body.from;
      if (typeof body.until === "string" && DATETIME_RE.test(body.until)) next.until = body.until;
      let action = "support.grant.update";
      let detail = "Updated support access window";
      if (body.status !== undefined) {
        const status = String(body.status);
        const allowed: Record<string, string[]> = { requested: ["active", "denied"], active: ["revoked"] };
        if (!(allowed[prev.status] ?? []).includes(status)) throw new ConflictException(`Cannot move a ${prev.status} grant to ${status}`);
        next.status = status;
        if (status === "active" || status === "denied") next.grantedBy = me.name;
        action = status === "active" ? "support.grant.approve" : status === "denied" ? "support.grant.deny" : "support.grant.revoke";
        detail = `${status === "active" ? "Granted" : status === "denied" ? "Denied" : "Revoked"} support access for ${prev.requestedBy}`;
        if (status === "revoked") {
          await client.query(
            `UPDATE platform_support_sessions SET payload = jsonb_set(payload, '{endedAt}', to_jsonb($2::text))
             WHERE grant_id = $1 AND NOT (payload ? 'endedAt')`,
            [id, nowIso()],
          );
        }
      }
      await client.query("UPDATE platform_support_grants SET payload = $2::jsonb, updated_at = now() WHERE id = $1", [id, JSON.stringify(next)]);
      await audit(client, me.id, action, detail, prev.tenantId);
      return next;
    });
  }

  @Post("sessions")
  async startSession(@Req() request: RequestWithCookies, @Body() body: { grantId?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    if (!isStr(body.grantId, 64)) throw new BadRequestException("grantId is required");
    return this.tx(async (client) => {
      const g = await client.query("SELECT payload FROM platform_support_grants WHERE id = $1", [body.grantId]);
      const grant = g.rows[0]?.payload;
      if (!grant) throw new NotFoundException("Grant not found");
      if (grant.status !== "active" || Date.parse(grant.until) < Date.now()) throw new ForbiddenException("This grant is not active");
      const session = { id: newId("is"), tenantId: grant.tenantId, staff: me.name, grantId: grant.id, startedAt: nowIso(), actions: 0, reason: grant.reason };
      await client.query(
        "INSERT INTO platform_support_sessions (id, tenant_id, grant_id, payload) VALUES ($1, $2, $3, $4::jsonb)",
        [session.id, grant.tenantId, grant.id, JSON.stringify(session)],
      );
      await audit(client, me.id, "support.session.start", `Started ${grant.scope === "read_only" ? "read-only" : "configure"} session`, grant.tenantId);
      return session;
    });
  }

  @Post("sessions/:id/end")
  @HttpCode(200)
  async endSession(@Req() request: RequestWithCookies, @Param("id") id: string) {
    const me = await requireSuperAdmin(this.auth, request);
    return this.tx(async (client) => {
      const current = await client.query("SELECT payload FROM platform_support_sessions WHERE id = $1 FOR UPDATE", [id]);
      if (!current.rowCount) throw new NotFoundException("Session not found");
      const prev = current.rows[0].payload;
      if (prev.endedAt) return prev;
      const next = { ...prev, endedAt: nowIso() };
      await client.query("UPDATE platform_support_sessions SET payload = $2::jsonb WHERE id = $1", [id, JSON.stringify(next)]);
      await audit(client, me.id, "support.session.end", "Ended support session", prev.tenantId);
      return next;
    });
  }

  /* ---------------- Staff ---------------- */

  @Post("staff")
  async inviteStaff(@Req() request: RequestWithCookies, @Body() body: { name?: unknown; email?: unknown; role?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    if (!isStr(body.name, 120)) throw new BadRequestException("Name is required");
    if (typeof body.email !== "string" || !/^[^\s@]+@factoryerp\.in$/i.test(body.email.trim())) throw new BadRequestException("Use an @factoryerp.in address");
    if (!STAFF_ROLES.includes(String(body.role))) throw new BadRequestException("Invalid role");
    const role = String(body.role);
    const id = newId("ps");
    try {
      await this.tx(async (client) => {
        await client.query(
          `INSERT INTO platform_staff (id, email, name, role, status, two_factor)
           VALUES ($1, $2, $3, $4, 'invited', $5)`,
          [id, (body.email as string).trim().toLowerCase(), (body.name as string).trim(), role, role === "super_admin" ? "hardware_key" : "totp"],
        );
        await audit(client, me.id, "staff.invite", `Invited ${(body.name as string).trim()} as ${role}`);
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new ConflictException("This person is already on the team");
      }
      throw error;
    }
    return (await this.listStaff()).find((s) => s.id === id);
  }

  @Patch("staff/:id")
  async updateStaff(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { status?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    if (id === me.id) throw new ForbiddenException("You cannot change your own account");
    if (body.status !== "active" && body.status !== "disabled") throw new BadRequestException("Invalid status");
    const status = body.status;
    await this.tx(async (client) => {
      const current = await client.query("SELECT name, status, password_hash FROM platform_staff WHERE id = $1 FOR UPDATE", [id]);
      const row = current.rows[0];
      if (!row) throw new NotFoundException("Staff member not found");
      // An invited member without a password stays "invited" when re-enabled.
      const nextStatus = status === "active" && !row.password_hash ? "invited" : status;
      await client.query("UPDATE platform_staff SET status = $2 WHERE id = $1", [id, nextStatus]);
      if (status === "disabled") {
        await client.query("UPDATE platform_sessions SET revoked_at = now() WHERE staff_id = $1 AND revoked_at IS NULL", [id]);
      }
      await audit(client, me.id, status === "disabled" ? "staff.disable" : "staff.enable", `${status === "disabled" ? "Disabled" : "Re-enabled"} ${row.name}`);
    });
    return (await this.listStaff()).find((s) => s.id === id);
  }

  @Post("staff/:id/revoke-sessions")
  @HttpCode(200)
  async revokeStaffSessions(@Req() request: RequestWithCookies, @Param("id") id: string) {
    const me = await requireSuperAdmin(this.auth, request);
    if (id === me.id) throw new ForbiddenException("Sign out instead of revoking your own sessions");
    const result = await this.database.pool.query(
      "UPDATE platform_sessions SET revoked_at = now() WHERE staff_id = $1 AND revoked_at IS NULL",
      [id],
    );
    await audit(this.database.pool, me.id, "staff.sessions.revoke", `Revoked ${result.rowCount ?? 0} session(s)`);
    return { revoked: result.rowCount ?? 0 };
  }

  /* ---------------- Helpers ---------------- */

  private async listStaff() {
    const result = await this.database.pool.query(
      `SELECT id, name, email, role, two_factor AS "twoFactor", status, (password_hash IS NOT NULL) AS "hasPassword",
              COALESCE(to_char(last_active_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'), '') AS "lastActive"
       FROM platform_staff ORDER BY created_at`,
    );
    return result.rows.map((r) => ({ ...r, invited: r.status === "invited", status: r.status === "disabled" ? "disabled" : "active" }));
  }

  private async health() {
    const pool = this.database.pool;
    const started = Date.now();
    let dbOk = true;
    let counts = { tenants: 0, sessions: 0, grants: 0 };
    try {
      const r = await pool.query(
        `SELECT (SELECT count(*) FROM platform_tenants)::int AS tenants,
                (SELECT count(*) FROM platform_sessions WHERE revoked_at IS NULL AND expires_at > now())::int AS sessions,
                (SELECT count(*) FROM platform_support_grants WHERE payload->>'status' = 'requested')::int AS grants`,
      );
      counts = r.rows[0];
    } catch {
      dbOk = false;
    }
    const latency = Date.now() - started;
    const mem = process.memoryUsage();
    return [
      {
        key: "api", name: "Platform API", kind: "infra", status: "operational",
        metric: `Up ${Math.floor(process.uptime() / 3600)}h ${Math.floor((process.uptime() % 3600) / 60)}m`,
        detail: `Node ${process.version} · ${Math.round(mem.rss / 1024 / 1024)} MB RSS`,
      },
      {
        key: "db", name: "PostgreSQL", kind: "infra",
        status: !dbOk ? "down" : latency > 500 ? "degraded" : "operational",
        metric: dbOk ? `${latency} ms round-trip` : "Unreachable",
        detail: dbOk ? `${counts.tenants} tenant(s) provisioned` : "Check DATABASE_URL and the database container",
      },
      {
        key: "auth", name: "Staff sign-in sessions", kind: "infra", status: dbOk ? "operational" : "down",
        metric: `${counts.sessions} active session(s)`, detail: "",
      },
      {
        key: "q_support", name: "Support access requests", kind: "queue", status: dbOk ? "operational" : "down",
        metric: `${counts.grants} awaiting tenant approval`, detail: "",
      },
    ];
  }

  private async insertInvoice(
    client: PoolClient,
    me: PlatformIdentity,
    inv: { tenantId: string; date: string; dueDate: string; period: string; description: string; amount: number; gst: number; status: string },
  ) {
    const tenant = await this.assertTenant(client, inv.tenantId);
    const seq = await client.query("SELECT nextval('platform_invoice_number_seq') AS n");
    const invoice = {
      id: newId("si"),
      number: `FE/SUB/${financialYear()}/${String(seq.rows[0].n).padStart(4, "0")}`,
      ...inv,
      period: inv.period.trim(),
      description: inv.description.trim(),
      gst: Math.round(inv.gst * 100) / 100,
    };
    await client.query(
      "INSERT INTO platform_invoices (id, tenant_id, number, payload) VALUES ($1, $2, $3, $4::jsonb)",
      [invoice.id, inv.tenantId, invoice.number, JSON.stringify(invoice)],
    );
    await audit(client, me.id, "billing.create", `${inv.status === "due" ? "Sent" : "Drafted"} ${invoice.number} for ${tenant.shortName}`, inv.tenantId);
    return invoice;
  }

  private async assertTenant(client: PoolClient, id: string) {
    const r = await client.query("SELECT payload FROM platform_tenants WHERE id = $1", [id]);
    if (!r.rowCount) throw new NotFoundException("Tenant not found");
    return r.rows[0].payload as { shortName: string };
  }

  private async tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
