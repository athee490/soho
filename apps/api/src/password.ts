import argon2 from "argon2";
import bcrypt from "bcryptjs";

export const ARGON2ID_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const DUMMY_ARGON2ID_HASH = "$argon2id$v=19$m=19456,t=2,p=1$tc/7jZ3Ru2wTXavn+cikcg$E2nHSPAJ9hnDeZ+cnucTM9wScJBNGvx7SGUxmOQDaTs";

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2ID_OPTIONS);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  try {
    if (passwordHash.startsWith("$argon2id$")) return await argon2.verify(passwordHash, password);
    if (/^\$2[aby]\$\d{2}\$/.test(passwordHash)) return await bcrypt.compare(password, passwordHash);
    return false;
  } catch {
    return false;
  }
}

export function needsPasswordHashUpgrade(passwordHash: string): boolean {
  const parameters = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(passwordHash);
  if (!parameters) return true;
  return Number(parameters[1]) < ARGON2ID_OPTIONS.memoryCost || Number(parameters[2]) < ARGON2ID_OPTIONS.timeCost || Number(parameters[3]) < ARGON2ID_OPTIONS.parallelism;
}

export function assertPasswordPolicy(password: string): void {
  if (
    password.length < 14 || password.length > 256 ||
    !/[A-Z]/.test(password) || !/[a-z]/.test(password) ||
    !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password) ||
    /^(.)\1{13,}$/s.test(password)
  ) {
    throw Object.assign(
      new Error("Password must be 14–256 characters and include upper- and lower-case letters, a digit, and a symbol; repetitive passwords are not allowed."),
      { statusCode: 400, code: "WEAK_PASSWORD" },
    );
  }
}
