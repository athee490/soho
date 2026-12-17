import { z } from "zod";

export const cursorSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T.*\|[0-9a-f-]{36}$/i).max(120).optional();
export const pageSizeSchema = z.coerce.number().int().min(1).max(100).default(25);

export type CursorPage = { limit: number; cursor?: string };

export function parseCursor(value: string | undefined): { updatedAt: string; id: string } | undefined {
  if (!value) return undefined;
  const parsed = cursorSchema.parse(value);
  if (!parsed) return undefined;
  const separator = parsed.lastIndexOf("|");
  return { updatedAt: parsed.slice(0, separator), id: parsed.slice(separator + 1) };
}

export function makeCursor(updatedAt: Date | string, id: string): string {
  return `${new Date(updatedAt).toISOString()}|${id}`;
}
