import { createHash, randomBytes } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { verify } from "argon2";
import { authenticator } from "otplib";
import { Database } from "./database";

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

export interface PlatformIdentity {
  id: string;
  email: string;
  name: string;
  role: "super_admin" | "onboarding" | "support" | "billing";
}

export type LoginStart =
  | { challenge: string; expiresInSeconds: number }
  | { session: string; maxAgeSeconds: number; authenticated: true };

@Injectable()
export class AuthService {
  constructor(private readonly database: Database) {}

  async beginLogin(email: string, password: string, skipSecondFactor: boolean): Promise<LoginStart> {
    const result = await this.database.pool.query(
      `SELECT id, password_hash, status, role
       FROM platform_staff
       WHERE email = $1`,
      [email.trim().toLowerCase()],
    );
    const staff = result.rows[0] as { id: string; password_hash: string; status: string; role: string } | undefined;
    if (!staff || staff.status !== "active" || staff.role !== "super_admin" || !(await verify(staff.password_hash, password))) {
      throw new UnauthorizedException("Incorrect email or password");
    }

    if (skipSecondFactor) return this.createPasswordOnlySession(staff.id);

    const challenge = newToken();
    await this.database.pool.query(
      `INSERT INTO platform_login_challenges (token_hash, staff_id, expires_at)
       VALUES ($1, $2, $3)`,
      [hashToken(challenge), staff.id, new Date(Date.now() + CHALLENGE_TTL_MS)],
    );
    return { challenge, expiresInSeconds: CHALLENGE_TTL_MS / 1000 };
  }

  async verifySecondFactor(challenge: string, code: string, totpSecret: string) {
    const client = await this.database.pool.connect();
    const session = newToken();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `SELECT c.token_hash, c.staff_id, s.status
         FROM platform_login_challenges c
         JOIN platform_staff s ON s.id = c.staff_id
         WHERE c.token_hash = $1 AND c.consumed_at IS NULL AND c.expires_at > now()
         FOR UPDATE OF c`,
        [hashToken(challenge)],
      );
      const row = result.rows[0] as { token_hash: string; staff_id: string; status: string } | undefined;
      if (!row || row.status !== "active" || !authenticator.check(code, totpSecret)) {
        throw new UnauthorizedException("Invalid or expired verification code");
      }

      await client.query("UPDATE platform_login_challenges SET consumed_at = now() WHERE token_hash = $1", [row.token_hash]);
      await client.query(
        `INSERT INTO platform_sessions (token_hash, staff_id, expires_at)
         VALUES ($1, $2, $3)`,
        [hashToken(session), row.staff_id, new Date(Date.now() + SESSION_TTL_MS)],
      );
      await client.query("UPDATE platform_staff SET last_active_at = now() WHERE id = $1", [row.staff_id]);
      await client.query(
        "INSERT INTO platform_audit (staff_id, action, detail) VALUES ($1, 'staff.login', 'Signed in with password and TOTP')",
        [row.staff_id],
      );
      await client.query("COMMIT");
      return { session, maxAgeSeconds: SESSION_TTL_MS / 1000 };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async createPasswordOnlySession(staffId: string) {
    const client = await this.database.pool.connect();
    const session = newToken();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO platform_sessions (token_hash, staff_id, expires_at)
         VALUES ($1, $2, $3)`,
        [hashToken(session), staffId, new Date(Date.now() + SESSION_TTL_MS)],
      );
      await client.query("UPDATE platform_staff SET last_active_at = now() WHERE id = $1", [staffId]);
      await client.query(
        "INSERT INTO platform_audit (staff_id, action, detail) VALUES ($1, 'staff.login', 'Signed in with local password-only mode')",
        [staffId],
      );
      await client.query("COMMIT");
      return { session, maxAgeSeconds: SESSION_TTL_MS / 1000, authenticated: true as const };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getIdentity(session: string): Promise<PlatformIdentity | null> {
    const result = await this.database.pool.query(
      `SELECT s.id, s.email, s.name, s.role
       FROM platform_sessions p
       JOIN platform_staff s ON s.id = p.staff_id
       WHERE p.token_hash = $1 AND p.revoked_at IS NULL AND p.expires_at > now()
         AND s.status = 'active'`,
      [hashToken(session)],
    );
    return (result.rows[0] as PlatformIdentity | undefined) ?? null;
  }

  async endSession(session: string) {
    await this.database.pool.query(
      `WITH ended AS (
         UPDATE platform_sessions SET revoked_at = now()
         WHERE token_hash = $1 AND revoked_at IS NULL
         RETURNING staff_id
       )
       INSERT INTO platform_audit (staff_id, action, detail)
       SELECT staff_id, 'staff.logout', 'Signed out' FROM ended`,
      [hashToken(session)],
    );
  }
}
