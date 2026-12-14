import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { AuthService } from "./auth.service";

const COOKIE_NAME = "factoryerp_platform_session";
const isProduction = process.env.NODE_ENV === "production";

type RequestWithCookies = FastifyRequest & { cookies?: Record<string, string> };

@Controller("v1/auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("login")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(@Body() body: { email?: string; password?: string }, @Res({ passthrough: true }) reply: FastifyReply) {
    if (typeof body.email !== "string" || typeof body.password !== "string" || !body.email || !body.password) {
      throw new UnauthorizedException("Email and password are required");
    }
    if (!/^[^\s@]+@factoryerp\.in$/i.test(body.email.trim())) {
      throw new UnauthorizedException("Use an active @factoryerp.in super-admin account");
    }
    const skipSecondFactor =
      process.env.NODE_ENV !== "production" &&
      process.env.DISABLE_LOCAL_ADMIN_TOTP === "true";
    const result = await this.auth.beginLogin(body.email, body.password, skipSecondFactor);
    if ("session" in result) {
      reply.setCookie(COOKIE_NAME, result.session, {
        httpOnly: true,
        secure: isProduction || process.env.SESSION_COOKIE_SECURE === "true",
        sameSite: "strict",
        path: "/",
        maxAge: result.maxAgeSeconds,
      });
      return { authenticated: true };
    }
    return result;
  }

  @Post("2fa/verify")
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async verify(@Body() body: { challenge?: string; code?: string }, @Res({ passthrough: true }) reply: FastifyReply) {
    const secret = process.env.PLATFORM_ADMIN_TOTP_SECRET;
    if (!secret) throw new Error("PLATFORM_ADMIN_TOTP_SECRET must be configured");
    if (typeof body.challenge !== "string" || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      throw new UnauthorizedException("Enter the 6-digit authenticator code");
    }

    const result = await this.auth.verifySecondFactor(body.challenge, body.code, secret);
    reply.setCookie(COOKIE_NAME, result.session, {
      httpOnly: true,
      secure: isProduction || process.env.SESSION_COOKIE_SECURE === "true",
      sameSite: "strict",
      path: "/",
      maxAge: result.maxAgeSeconds,
    });
    return { ok: true };
  }

  @Get("me")
  async me(@Req() request: RequestWithCookies) {
    const session = request.cookies?.[COOKIE_NAME];
    if (!session) throw new UnauthorizedException();
    const identity = await this.auth.getIdentity(session);
    if (!identity) throw new UnauthorizedException();
    return { user: identity };
  }

  @Post("logout")
  @HttpCode(200)
  async logout(@Req() request: RequestWithCookies, @Res({ passthrough: true }) reply: FastifyReply) {
    const session = request.cookies?.[COOKIE_NAME];
    if (session) await this.auth.endSession(session);
    reply.clearCookie(COOKIE_NAME, { path: "/", sameSite: "strict", secure: isProduction });
    return { ok: true };
  }
}
