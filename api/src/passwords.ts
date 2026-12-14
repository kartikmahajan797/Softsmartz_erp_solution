import { BadRequestException } from "@nestjs/common";
import { argon2id, hash } from "argon2";

/** Password policy for tenant users and platform staff set from the super-admin console. */
export function assertStrongPassword(password: unknown): asserts password is string {
  if (typeof password !== "string") throw new BadRequestException("Password is required");
  if (password.length < 10 || password.length > 128) throw new BadRequestException("Password must be 10–128 characters");
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new BadRequestException("Password must contain letters and numbers");
}

export const hashPassword = (password: string) => hash(password, { type: argon2id });
