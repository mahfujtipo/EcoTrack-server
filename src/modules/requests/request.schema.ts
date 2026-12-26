import { z } from "zod";
import { PAYMENT_STATUSES, REQUEST_STATUSES } from "../../types/index.js";
import { dateParam, isOrdered } from "../../utils/date-range.js";
import { filter, listQuery } from "../../utils/pagination.js";
import { futureDate, imageUrl, objectId, optionalText, text, today, weight } from "../../utils/validation.js";

const unique = (items: { categoryId: string }[]) => new Set(items.map((i) => i.categoryId)).size === items.length;
const categoryItems = <T extends z.ZodType<{ categoryId: string }>>(item: T) =>
  z.array(item).min(1).max(30).refine(unique, "Each category may appear only once");

// Unknown keys (prices, totals, status, operatorId...) are stripped, never trusted.
/** Renames alternative field names before validation. */
const aliases = <S extends z.ZodType>(names: Record<string, string>, schema: S) =>
  z.preprocess((value) => {
    if (typeof value !== "object" || value === null) return value;
    const copy = { ...(value as Record<string, unknown>) };
    for (const [from, to] of Object.entries(names)) {
      copy[to] ??= copy[from];
    }
    return copy;
  }, schema);

/** The pickup fields may be nested under `pickup` or sent at the top level. */
const nestPickup = (value: unknown) => {
  const body = value as Record<string, unknown> | null;
  return body && typeof body === "object" && body.pickup === undefined ? { ...body, pickup: body } : value;
};

const createRequestShape = z.object({
  items: categoryItems(aliases({ image: "wasteImageUrl" }, z.object({
    categoryId: objectId,
    estimatedWeight: weight.refine((v) => v > 0, "Must be greater than zero"),
    description: optionalText(500),
    wasteImageUrl: imageUrl.optional(),
  }))),
  pickup: aliases({ timeSlot: "preferredTimeSlot" }, z.object({
    address: text(500),
    areaId: objectId,
    preferredDate: futureDate,
    preferredTimeSlot: text(40),
    instructions: optionalText(1000),
  })),
});
export const createRequestSchema = z.preprocess(nestPickup, createRequestShape);

export const cancelSchema = z.object({ reason: optionalText(500) });
export const rejectSchema = z.object({ reason: text(500) });
export const assignSchema = z.object({ operatorId: objectId });
export const scheduleSchema = aliases({ scheduledSlot: "scheduledTimeSlot" },
  z.object({ scheduledDate: futureDate, scheduledTimeSlot: text(40) }));

export const collectionSchema = aliases({ collectionNotes: "notes", proofImage: "proofImageUrl", collectionDate: "collectedAt" }, z.object({
  items: categoryItems(z.object({ categoryId: objectId, actualWeight: weight })),
  // a date input sends YYYY-MM-DD; a full ISO datetime is also accepted
  collectedAt: z.union([z.iso.datetime({ offset: true }), z.iso.date().refine((d) => d <= today(), "Collection date cannot be in the future")])
    .refine((d) => d.length === 10 || Date.parse(d) <= Date.now() + 5 * 60_000, "Collection date cannot be in the future")
    .transform((d) => new Date(d))
    .optional(),
  notes: optionalText(1000),
  proofImageUrl: imageUrl.optional(),
}));

/** The frontend saves one category at a time, without the `records` wrapper. */
const wrapRecord = (value: unknown) => {
  const body = value as Record<string, unknown> | null;
  return body && typeof body === "object" && body.records === undefined && body.categoryId
    ? { records: [{ ...body, processingNotes: body.processingNotes ?? body.notes }] }
    : value;
};

export const recyclingSchema = z.preprocess(wrapRecord, z.object({
  records: categoryItems(aliases({ centerId: "recyclingCenterId" }, z.object({
    categoryId: objectId,
    recyclableWeight: weight,
    nonRecyclableWeight: weight,
    actualCollectedWeight: weight.optional(),
    recyclingCenterId: z.preprocess((v) => (v === "" || v === null ? undefined : v), objectId.optional()),
    processingNotes: optionalText(1000),
  }))),
}));

export const requestListQuery = listQuery(["createdAt", "status", "estimatedTotalFee", "finalTotalFee", "preferredDate"]).extend({
  from: dateParam, // request date
  to: dateParam,
  pickupFrom: dateParam, // confirmed pickup date, or the preferred one until scheduled
  pickupTo: dateParam,
  status: filter(z.enum(REQUEST_STATUSES)),
  paymentStatus: filter(z.enum(PAYMENT_STATUSES)),
  areaId: filter(objectId),
  sort: filter(z.enum(["newest", "oldest"])),
}).refine((q) => isOrdered(q.from, q.to) && isOrdered(q.pickupFrom, q.pickupTo),
  { message: "Start date must not be after end date", path: ["from"] });

export type CreateRequestInput = z.output<typeof createRequestShape>;
export type CollectionInput = z.output<typeof collectionSchema>;
export type RecyclingInput = z.output<typeof recyclingSchema>;
export type RequestListQuery = z.output<typeof requestListQuery>;
