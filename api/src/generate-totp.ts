import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { authenticator } from "otplib";

async function setupTotp() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Generate authenticator secrets through the production secret-management workflow");
  }
  const envPath = join(process.cwd(), ".env");
  const content = await readFile(envPath, "utf8");
  if (!/^PLATFORM_ADMIN_TOTP_SECRET=$/m.test(content)) {
    throw new Error("Set PLATFORM_ADMIN_TOTP_SECRET= in api/.env before generating a new secret");
  }

  const secret = authenticator.generateSecret();
  await writeFile(envPath, content.replace(/^PLATFORM_ADMIN_TOTP_SECRET=$/m, `PLATFORM_ADMIN_TOTP_SECRET=${secret}`));
  console.log("Authenticator secret saved in api/.env. Add its Base32 value to your authenticator app.");
}

void setupTotp();
