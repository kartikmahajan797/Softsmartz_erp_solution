import { Controller, ForbiddenException, Get, Req, UnauthorizedException } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthService } from "./auth.service";
import { Database } from "./database";

type RequestWithCookies = FastifyRequest & { cookies?: Record<string, string> };

@Controller("v1/platform/audit")
export class PlatformAuditController {
  constructor(
    private readonly auth: AuthService,
    private readonly database: Database,
  ) {}

  @Get()
  async list(@Req() request: RequestWithCookies) {
    const token = request.cookies?.factoryerp_platform_session;
    if (!token) throw new UnauthorizedException();
    const identity = await this.auth.getIdentity(token);
    if (!identity) throw new UnauthorizedException();
    if (identity.role !== "super_admin") throw new ForbiddenException();

    const result = await this.database.pool.query(
      `SELECT a.id, a.at, COALESCE(s.name, 'Former staff') AS staff,
              a.action, a.detail, a.tenant_id AS "tenantId"
       FROM platform_audit a
       LEFT JOIN platform_staff s ON s.id = a.staff_id
       ORDER BY a.at DESC
       LIMIT 500`,
    );
    return result.rows.map((row) => ({ ...row, id: String(row.id), at: new Date(row.at).toISOString() }));
  }
}
