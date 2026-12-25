import { createHash } from "node:crypto";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { Database } from "./database";
import { tenantFeatures } from "./entitlements";
import type { RequestWithCookies } from "./platform-guard";

export const TENANT_COOKIE = "factoryerp_tenant_session";
export const hashTenantToken = (t: string) => createHash("sha256").update(t).digest("hex");

export interface TenantUserIdentity {
  userId: string;
  name: string;
  role: string;
  tenantId: string;
  tenantStatus: string;
  features: string[];
  /** Where the request came from, for the audit trail. */
  ip?: string;
  device?: string;
}

/** The signed-in tenant user, from the session cookie. Throws 401 when there is no valid session. */
export async function requireTenantUser(database: Database, request: RequestWithCookies): Promise<TenantUserIdentity> {
  const token = request.cookies?.[TENANT_COOKIE];
  if (!token) throw new UnauthorizedException();
  const r = await database.pool.query(
    `SELECT u.id, u.name, u.role, t.id AS tenant_id, t.payload->>'status' AS tenant_status,
            t.payload->>'plan' AS plan, t.payload->'overrides' AS overrides
     FROM tenant_sessions s
     JOIN tenant_users u ON u.id = s.user_id
     JOIN platform_tenants t ON t.id = u.tenant_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'`,
    [hashTenantToken(token)],
  );
  const row = r.rows[0];
  if (!row) throw new UnauthorizedException();
  return {
    userId: row.id,
    name: row.name,
    role: row.role,
    tenantId: row.tenant_id,
    tenantStatus: row.tenant_status,
    features: await tenantFeatures(database.pool, row.plan, row.overrides),
    ip: request.ip,
    device: String(request.headers?.["user-agent"] ?? "").slice(0, 200),
  };
}

/** Throws 403 unless super admin has enabled the feature for this tenant. */
export function requireFeature(user: TenantUserIdentity, feature: string) {
  if (!user.features.includes(feature)) throw new ForbiddenException("This module is not enabled for your company");
}
