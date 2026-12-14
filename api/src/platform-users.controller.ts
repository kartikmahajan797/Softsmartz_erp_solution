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
import { AuthService } from "./auth.service";
import { Database } from "./database";
import { assertStrongPassword, hashPassword } from "./passwords";
import { requireSuperAdmin, type RequestWithCookies } from "./platform-guard";

/*
 * User management from the super-admin console: tenant users (incl. each tenant's super admin, role "owner")
 * and passwords for tenant users and platform staff.
 */

export const TENANT_ROLES = ["owner", "manager", "production", "store", "accountant", "sales"] as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const TENANT_USER_COLUMNS = `u.id, u.tenant_id AS "tenantId", u.name, u.email, u.role, u.status,
  (u.password_hash IS NOT NULL) AS "hasPassword",
  COALESCE(to_char(u.password_set_at, 'YYYY-MM-DD"T"HH24:MI:SS'), '') AS "passwordSetAt",
  COALESCE(to_char(u.last_login_at, 'YYYY-MM-DD"T"HH24:MI:SS'), '') AS "lastLogin",
  to_char(u.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS "createdAt"`;

const isUniqueViolation = (e: unknown) => typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "23505";

@Controller("v1/platform")
export class PlatformUsersController {
  constructor(
    private readonly auth: AuthService,
    private readonly database: Database,
  ) {}

  @Get("users")
  async list(@Req() request: RequestWithCookies) {
    await requireSuperAdmin(this.auth, request);
    const r = await this.database.pool.query(`SELECT ${TENANT_USER_COLUMNS} FROM tenant_users u ORDER BY u.created_at`);
    return r.rows;
  }

  @Post("tenants/:tenantId/users")
  async create(
    @Req() request: RequestWithCookies,
    @Param("tenantId") tenantId: string,
    @Body() body: { name?: unknown; email?: unknown; role?: unknown; password?: unknown },
  ) {
    const me = await requireSuperAdmin(this.auth, request);
    if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 120) throw new BadRequestException("Name is required");
    if (typeof body.email !== "string" || !EMAIL_RE.test(body.email.trim())) throw new BadRequestException("Enter a valid email");
    if (!TENANT_ROLES.includes(body.role as (typeof TENANT_ROLES)[number])) throw new BadRequestException("Invalid role");
    const password = body.password === undefined || body.password === "" ? null : body.password;
    if (password !== null) assertStrongPassword(password);
    const passwordHash = password ? await hashPassword(password) : null;
    const id = `tu_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

    try {
      await this.tx(async (client) => {
        const t = await client.query("SELECT payload->>'shortName' AS name FROM platform_tenants WHERE id = $1", [tenantId]);
        if (!t.rowCount) throw new NotFoundException("Tenant not found");
        await client.query(
          `INSERT INTO tenant_users (id, tenant_id, name, email, role, password_hash, status, password_set_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, tenantId, (body.name as string).trim(), (body.email as string).trim().toLowerCase(), body.role, passwordHash,
            passwordHash ? "active" : "invited", passwordHash ? new Date() : null],
        );
        await this.audit(client, me.id, "tenant.user.create", `Added ${(body.name as string).trim()} (${body.role}) to ${t.rows[0].name}${passwordHash ? " with a password" : ""}`, tenantId);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException("A user with this email already exists");
      throw e;
    }
    return this.get(id);
  }

  @Patch("users/:id")
  async update(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { name?: unknown; role?: unknown; status?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    await this.tx(async (client) => {
      const cur = await client.query("SELECT * FROM tenant_users WHERE id = $1 FOR UPDATE", [id]);
      const u = cur.rows[0];
      if (!u) throw new NotFoundException("User not found");
      const next = { name: u.name as string, role: u.role as string, status: u.status as string };
      const changes: string[] = [];
      if (body.name !== undefined) {
        if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 120) throw new BadRequestException("Invalid name");
        next.name = body.name.trim();
        changes.push("name");
      }
      if (body.role !== undefined) {
        if (!TENANT_ROLES.includes(body.role as (typeof TENANT_ROLES)[number])) throw new BadRequestException("Invalid role");
        next.role = body.role as string;
        changes.push(`role → ${next.role}`);
      }
      if (body.status !== undefined) {
        if (body.status !== "active" && body.status !== "disabled") throw new BadRequestException("Invalid status");
        // Re-enabling a user who never had a password keeps them "invited".
        next.status = body.status === "active" && !u.password_hash ? "invited" : body.status;
        changes.push(body.status === "disabled" ? "disabled" : "re-enabled");
      }
      if (!changes.length) throw new BadRequestException("Nothing to update");

      const losesOwner = u.role === "owner" && u.status === "active" && (next.role !== "owner" || next.status !== "active");
      if (losesOwner) {
        const others = await client.query(
          "SELECT count(*)::int AS n FROM tenant_users WHERE tenant_id = $1 AND role = 'owner' AND status = 'active' AND id <> $2",
          [u.tenant_id, id],
        );
        if (others.rows[0].n === 0) throw new ConflictException("Each tenant needs at least one active tenant super admin");
      }

      await client.query("UPDATE tenant_users SET name = $2, role = $3, status = $4 WHERE id = $1", [id, next.name, next.role, next.status]);
      if (next.status === "disabled") {
        await client.query("UPDATE tenant_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [id]);
      }
      await this.audit(client, me.id, "tenant.user.update", `${u.name}: ${changes.join(", ")}`, u.tenant_id);
    });
    return this.get(id);
  }

  @Post("users/:id/password")
  @HttpCode(200)
  async setPassword(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { password?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    assertStrongPassword(body.password);
    const passwordHash = await hashPassword(body.password);
    await this.tx(async (client) => {
      const r = await client.query(
        `UPDATE tenant_users SET password_hash = $2, password_set_at = now(),
                status = CASE WHEN status = 'invited' THEN 'active' ELSE status END
         WHERE id = $1 RETURNING name, role, tenant_id`,
        [id, passwordHash],
      );
      const u = r.rows[0];
      if (!u) throw new NotFoundException("User not found");
      // A new password signs the user out everywhere.
      await client.query("UPDATE tenant_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [id]);
      await this.audit(client, me.id, "tenant.user.password", `Set password for ${u.name}${u.role === "owner" ? " (tenant super admin)" : ""}`, u.tenant_id);
    });
    return this.get(id);
  }

  @Post("staff/:id/password")
  @HttpCode(200)
  async setStaffPassword(@Req() request: RequestWithCookies, @Param("id") id: string, @Body() body: { password?: unknown }) {
    const me = await requireSuperAdmin(this.auth, request);
    assertStrongPassword(body.password);
    const passwordHash = await hashPassword(body.password);
    await this.tx(async (client) => {
      const r = await client.query(
        `UPDATE platform_staff SET password_hash = $2, password_set_at = now(),
                status = CASE WHEN status = 'invited' THEN 'active' ELSE status END
         WHERE id = $1 RETURNING name`,
        [id, passwordHash],
      );
      if (!r.rowCount) throw new NotFoundException("Staff member not found");
      // Other people's sessions end; your own current session stays signed in.
      if (id !== me.id) await client.query("UPDATE platform_sessions SET revoked_at = now() WHERE staff_id = $1 AND revoked_at IS NULL", [id]);
      await this.audit(client, me.id, "staff.password", `Set password for ${r.rows[0].name}`);
    });
    return { ok: true };
  }

  private async get(id: string) {
    const r = await this.database.pool.query(`SELECT ${TENANT_USER_COLUMNS} FROM tenant_users u WHERE u.id = $1`, [id]);
    if (!r.rowCount) throw new ForbiddenException();
    return r.rows[0];
  }

  private async audit(client: PoolClient, staffId: string, action: string, detail: string, tenantId?: string) {
    await client.query("INSERT INTO platform_audit (staff_id, tenant_id, action, detail) VALUES ($1, $2, $3, $4)", [staffId, tenantId ?? null, action, detail]);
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
