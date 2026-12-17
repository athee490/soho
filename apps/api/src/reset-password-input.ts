import { z } from "zod";
import { assertPasswordPolicy } from "./password.js";

const resetInputSchema = z.object({
  email: z.string().email().max(320),
  emailConfirmation: z.string().email().max(320),
  newPassword: z.string().min(14).max(256),
  passwordConfirmation: z.string().min(14).max(256),
  operator: z.string().trim().min(1).max(120),
}).strict();

export type ResetPasswordInput = {
  email: string;
  password: string;
  operator: string;
};

export function parseResetPasswordInput(value: unknown): ResetPasswordInput {
  const input = resetInputSchema.parse(value);
  if (input.emailConfirmation !== input.email) throw new Error("The account email confirmation must match exactly.");
  if (input.passwordConfirmation !== input.newPassword) throw new Error("The password entries do not match.");
  assertPasswordPolicy(input.newPassword);
  return {
    email: input.email.trim().toLowerCase(),
    password: input.newPassword,
    operator: input.operator,
  };
}
