import { z } from "zod";
import { getEnv } from "../config/env.js";

export const dateParam = z.preprocess((v) => (v === "" ? undefined : v), z.iso.date().optional());

export const isOrdered = (from?: string, to?: string) => !from || !to || from <= to;

/** The instant a calendar day begins in the business time zone. */
function startOfDay(day: string, addDays = 0): Date {
  const utc = new Date(Date.parse(`${day}T00:00:00Z`) + addDays * 86_400_000);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: getEnv().BUSINESS_TIMEZONE, timeZoneName: "longOffset" })
    .formatToParts(utc).find((p) => p.type === "timeZoneName")!.value;
  const match = /([+-])(\d{2}):(\d{2})/.exec(name);
  const offset = match ? (match[1] === "+" ? 1 : -1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  return new Date(utc.getTime() - offset * 60_000);
}

/** For timestamps: both ends inclusive, as business-time days. */
export function instantRange(from?: string, to?: string) {
  if (!from && !to) return undefined;
  return { ...(from && { $gte: startOfDay(from) }), ...(to && { $lt: startOfDay(to, 1) }) };
}

/** For pickup dates, which are stored as UTC midnight of the calendar day. */
export function calendarRange(from?: string, to?: string) {
  if (!from && !to) return undefined;
  return { ...(from && { $gte: new Date(`${from}T00:00:00Z`) }), ...(to && { $lte: new Date(`${to}T00:00:00Z`) }) };
}
