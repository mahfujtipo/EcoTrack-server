import { z } from "zod";

export const updateProfileSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(80).optional(),
    phone: z.string().trim().regex(/^\+?[0-9\s-]{7,20}$/, "Invalid phone number").optional(),
    image: z.url({ protocol: /^https$/ }).max(2048).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Provide at least one field to update");
