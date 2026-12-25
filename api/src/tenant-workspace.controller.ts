import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Put, Query, Req } from "@nestjs/common";
import { type AuditRow, diff, verifyAudit, writeAudit } from "./tenant-audit";
import { DEFAULT_RULES } from "./tenant-approvals";
import { Database } from "./database";
import type { RequestWithCookies } from "./platform-guard";
import { requireTenantUser } from "./tenant-guard";
import { isNonNeg, isReq, isStr } from "./tenant-records";

/* Company settings that every module reads (approval rules, document templates, notifications, company profile) and the audit trail. */

type Json = Record<string, any>;
const ROLES = ["owner", "manager", "production", "store", "accountant", "sales"];
const LABEL: Record<string, string> = { approval_rules: "Approval rules", templates: "Document templates", notifications: "Notification settings", company: "Company profile" };
const list = (v: unknown, max: number, check: (x: Json) => boolean) => Array.isArray(v) && v.length <= max && v.every((x) => x && typeof x === "object" && check(x));

const VALID: Record<string, (p: Json) => boolean> = {
  approval_rules: (p) => list(p.rules, 50, (r) =>
    isReq(r.id, 64) && isReq(r.docType, 60) && ["amount_gt", "discount_gt", "credit_exceeded", "any"].includes(r.condition) &&
    isNonNeg(r.threshold) && ROLES.includes(r.approver) && typeof r.creatorCannotApprove === "boolean" && typeof r.active === "boolean"),
  templates: (p) => list(p.templates, 10, (t) =>
    ["invoice", "delivery", "jobwork", "po", "jobcard"].includes(t.key) && /^#[0-9a-fA-F]{6}$/.test(t.brandColour) && isStr(t.terms, 2000) && ["A4", "A5"].includes(t.paper)),
  notifications: (p) => list(p.events, 60, (e) => isReq(e.key, 60) && !!e.channels && typeof e.channels === "object") && list(p.reminders, 20, () => true),
  company: (p) => ["legalName", "address", "pan", "email", "phone", "bankName", "bankAccount", "ifsc", "invoiceFooter"].every((k) => isStr(p[k], 500)) && ["city", "pincode"].every((k) => p[k] === undefined || isStr(p[k], 80)),
};

@Controller("v1/tenant/workspace")
export class TenantWorkspaceController {
  constructor(private readonly database: Database) {}

  @Get("settings")
  async settings(@Req() request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    const r = await this.database.pool.query("SELECT key, payload FROM tenant_settings WHERE tenant_id = $1", [user.tenantId]);
    return { approval_rules: { rules: DEFAULT_RULES }, ...Object.fromEntries(r.rows.map((x) => [x.key, x.payload])) };
  }

  @Put("settings/:key")
  async save(@Req() request: RequestWithCookies, @Param("key") key: string, @Body() body: { payload?: unknown }) {
    const user = await requireTenantUser(this.database, request);
    if (!Object.hasOwn(VALID, key)) throw new NotFoundException();
    if (user.role !== "owner" && !(user.role === "accountant" && key !== "approval_rules")) throw new ForbiddenException("Your role cannot change these settings");
    if (["suspended", "offboarding"].includes(user.tenantStatus)) throw new ForbiddenException("This workspace is read-only");
    const p = body?.payload as Json;
    if (!p || typeof p !== "object" || Array.isArray(p) || JSON.stringify(p).length > 200_000 || !VALID[key](p)) throw new BadRequestException("Invalid settings");
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const old = await client.query("SELECT payload FROM tenant_settings WHERE tenant_id = $1 AND key = $2 FOR UPDATE", [user.tenantId, key]);
      await client.query(
        `INSERT INTO tenant_settings (tenant_id, key, payload, updated_by) VALUES ($1, $2, $3::jsonb, $4)
         ON CONFLICT (tenant_id, key) DO UPDATE SET payload = EXCLUDED.payload, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [user.tenantId, key, JSON.stringify(p), user.userId]);
      await writeAudit(client, user, { module: "Settings", action: "update", summary: `${LABEL[key]} changed`, changes: diff(old.rows[0]?.payload, p) });
      await client.query("COMMIT");
      return p;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** Newest first; pass `before` (a sequence number) for the next page. */
  @Get("audit")
  async audit(@Req() request: RequestWithCookies, @Query("before") before?: string) {
    const user = await this.auditor(request);
    const from = before && /^\d{1,15}$/.test(before) ? Number(before) : Number.MAX_SAFE_INTEGER;
    const r = await this.database.pool.query(
      `SELECT seq::int AS seq, at, user_name AS "user", role, ip, device, module, action, doc, summary, changes, prev_hash AS "prevHash", hash
       FROM tenant_audit WHERE tenant_id = $1 AND seq < $2 ORDER BY seq DESC LIMIT 200`, [user.tenantId, from]);
    const total = await this.database.pool.query("SELECT count(*)::int AS n FROM tenant_audit WHERE tenant_id = $1", [user.tenantId]);
    return { entries: r.rows, total: total.rows[0].n };
  }

  @Get("audit/verify")
  async verify(@Req() request: RequestWithCookies) {
    const user = await this.auditor(request);
    const r = await this.database.pool.query("SELECT seq::int AS seq, at, user_name, role, module, action, doc, summary, changes, prev_hash, hash FROM tenant_audit WHERE tenant_id = $1 ORDER BY seq", [user.tenantId]);
    return verifyAudit(user.tenantId, r.rows.map((x) => ({ ...x, at: (x.at as Date).toISOString() })) as AuditRow[]);
  }

  private async auditor(request: RequestWithCookies) {
    const user = await requireTenantUser(this.database, request);
    if (!["owner", "accountant"].includes(user.role)) throw new ForbiddenException("Your role cannot see the audit log");
    return user;
  }
}
