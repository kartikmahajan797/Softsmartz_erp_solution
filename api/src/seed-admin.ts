import "dotenv/config";
import { argon2id, hash } from "argon2";
import { Pool } from "pg";

async function seedAdmin() {
  const { DATABASE_URL, PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD } = process.env;
  if (!DATABASE_URL || !PLATFORM_ADMIN_EMAIL || !PLATFORM_ADMIN_PASSWORD) {
    throw new Error("Set DATABASE_URL, PLATFORM_ADMIN_EMAIL, and PLATFORM_ADMIN_PASSWORD before seeding");
  }
  if (!/^[^\s@]+@factoryerp\.in$/i.test(PLATFORM_ADMIN_EMAIL)) {
    throw new Error("PLATFORM_ADMIN_EMAIL must be an @factoryerp.in address");
  }
  const allowWeakLocalPassword =
    process.env.NODE_ENV !== "production" &&
    process.env.ALLOW_WEAK_LOCAL_ADMIN_PASSWORD === "true";
  const minimumLength = allowWeakLocalPassword ? 8 : 14;
  if (PLATFORM_ADMIN_PASSWORD.length < minimumLength) {
    throw new Error(`PLATFORM_ADMIN_PASSWORD must be at least ${minimumLength} characters`);
  }
  if (allowWeakLocalPassword) {
    console.warn("Warning: weak super-admin password enabled for local development only");
  }

  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    const passwordHash = await hash(PLATFORM_ADMIN_PASSWORD, { type: argon2id });
    await pool.query(
      `INSERT INTO platform_staff (id, email, name, role, password_hash)
       VALUES ('ps1', $1, 'Kartik Mahajan', 'super_admin', $2)
       ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, status = 'active'`,
      [PLATFORM_ADMIN_EMAIL.trim().toLowerCase(), passwordHash],
    );
  } finally {
    await pool.end();
  }
}

void seedAdmin();
