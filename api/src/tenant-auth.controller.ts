import { createHash, randomBytes } from "node:crypto";
import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { verify } from "argon2";
import { Database } from "./database";
import { tenantFeatures } from "./entitlements";
import type { RequestWithCookies } from "./platform-guard";

/* Sign-in for tenant (ERP) users with the passwords set from the super-admin console. */

const COOKIE = "factoryerp_tenant_session";
const TTL_MS = 12 * 60 * 60 * 1000;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const secure = () => process.env.NODE_ENV === "production" || process.env.SESSION_COOKIE_SECURE === "true";

@Controller("v1/tenant-auth")
export class TenantAuthController {
  constructor(private readonly database: Database) {}

  @Post("login")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() raw: { email?: unknown; password?: unknown } | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    const body = raw ?? {};
    if (typeof body.email !== "string" || typeof body.password !== "string" || !body.email || !body.password) {
      throw new UnauthorizedException("Incorrect email or password");
    }
    const r = await this.database.pool.query(
      `SELECT u.id, u.password_hash, u.status, t.payload->>'status' AS tenant_status
       FROM tenant_users u JOIN platform_tenants t ON t.id = u.tenant_id
       WHERE u.email = $1`,
      [body.email.trim().toLowerCase()],
    );
    const u = r.rows[0];
    if (!u || u.status !== "active" || !u.password_hash || !(await verify(u.password_hash, body.password))) {
      throw new UnauthorizedException("Incorrect email or password");
    }
    if (u.tenant_status === "offboarding") throw new UnauthorizedException("This workspace is being offboarded");

    const token = randomBytes(32).toString("base64url");
    await this.database.pool.query("INSERT INTO tenant_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [hashToken(token), u.id, new Date(Date.now() + TTL_MS)]);
    await this.database.pool.query("UPDATE tenant_users SET last_login_at = now() WHERE id = $1", [u.id]);
    reply.setCookie(COOKIE, token, { httpOnly: true, secure: secure(), sameSite: "strict", path: "/", maxAge: TTL_MS / 1000 });
    return this.identity(token);
  }

  @Get("me")
  async me(@Req() request: RequestWithCookies) {
    const token = request.cookies?.[COOKIE];
    if (!token) throw new UnauthorizedException();
    return this.identity(token);
  }

  @Post("logout")
  @HttpCode(200)
  async logout(@Req() request: RequestWithCookies, @Res({ passthrough: true }) reply: FastifyReply) {
    const token = request.cookies?.[COOKIE];
    if (token) await this.database.pool.query("UPDATE tenant_sessions SET revoked_at = now() WHERE token_hash = $1", [hashToken(token)]);
    reply.clearCookie(COOKIE, { path: "/", sameSite: "strict", secure: secure() });
    return { ok: true };
  }

  private async identity(token: string) {
    const r = await this.database.pool.query(
      `SELECT u.id, u.name, u.email, u.role, t.id AS "tenantId", t.payload->>'name' AS "tenantName",
              t.payload->>'shortName' AS "tenantShortName", t.payload->>'status' AS "tenantStatus",
              t.payload->>'plan' AS "tenantPlan", t.payload->'overrides' AS "tenantOverrides",
              t.payload->>'gstin' AS "tenantGstin", t.payload->>'state' AS "tenantState",
              t.payload->>'turnoverBand' AS "tenantTurnoverBand", t.payload->>'city' AS "tenantCity"
       FROM tenant_sessions s
       JOIN tenant_users u ON u.id = s.user_id
       JOIN platform_tenants t ON t.id = u.tenant_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'`,
      [hashToken(token)],
    );
    const row = r.rows[0];
    if (!row) throw new UnauthorizedException();
    return {
      user: { id: row.id, name: row.name, email: row.email, role: row.role },
      tenant: {
        id: row.tenantId,
        name: row.tenantName,
        shortName: row.tenantShortName,
        status: row.tenantStatus,
        plan: row.tenantPlan,
        gstin: row.tenantGstin,
        state: row.tenantState,
        turnoverBand: row.tenantTurnoverBand,
        city: row.tenantCity,
      },
      // Modules this tenant may use, as set by super admin (plan + per-tenant overrides).
      features: await tenantFeatures(this.database.pool, row.tenantPlan, row.tenantOverrides),
    };
  }
}
