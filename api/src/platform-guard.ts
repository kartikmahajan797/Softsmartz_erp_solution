import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { AuthService, PlatformIdentity } from "./auth.service";

export type RequestWithCookies = FastifyRequest & { cookies?: Record<string, string> };

export async function requireSuperAdmin(auth: AuthService, request: RequestWithCookies): Promise<PlatformIdentity> {
  const token = request.cookies?.factoryerp_platform_session;
  if (!token) throw new UnauthorizedException();
  const identity = await auth.getIdentity(token);
  if (!identity) throw new UnauthorizedException();
  if (identity.role !== "super_admin") throw new ForbiddenException();
  return identity;
}
