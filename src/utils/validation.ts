import { z } from "zod";

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
export const idParams = z.object({ id: objectId });

const maxDecimals = (places: number) => (v: number) => Math.abs(v * 10 ** places - Math.round(v * 10 ** places)) < 1e-6;
export const weight = z.number().finite().min(0).max(100_000).refine(maxDecimals(3), "At most 3 decimal places");
export const price = z.number().finite().min(0).max(1_000_000).refine(maxDecimals(2), "At most 2 decimal places");

export const text = (max: number) => z.string().trim().min(1).max(max);
export const optionalText = (max: number) => z.string().trim().max(max).optional();
export const imageUrl = z.url({ protocol: /^https$/ }).max(2048);
export const phone = z.string().trim().regex(/^\+?[0-9\s-]{7,20}$/, "Invalid phone number");

const timeZone = () => process.env.BUSINESS_TIMEZONE || "Asia/Dhaka";
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: timeZone() }).format(new Date());

/** A calendar date (YYYY-MM-DD), not in the past, stored as UTC midnight. */
export const futureDate = z.iso
  .date()
  .refine((d) => d >= today(), "Date cannot be in the past")
  .transform((d) => new Date(`${d}T00:00:00.000Z`));
