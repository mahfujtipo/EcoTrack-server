import { z } from "zod";

/** Filter dropdowns commonly send "" or "all" to mean no filter. */
export const filter = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" || v === "all" || v === "ALL" ? undefined : v), schema.optional());

export const listQuery = <const F extends readonly [string, ...string[]]>(sortFields: F) =>
  z.object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    search: filter(z.string().trim().max(100)),
    sortBy: filter(z.enum(sortFields)),
    order: z.enum(["asc", "desc"]).default("desc"),
  });

/** Parameters sent by the admin ResourcePage: status=active|inactive and sort=name|price. */
export const resourceParams = {
  status: filter(z.enum(["active", "inactive"])),
  sort: filter(z.enum(["name", "price"])),
};

export const resourceQuery = <Q extends ListQuery & { sort?: "name" | "price"; status?: "active" | "inactive"; isActive?: boolean }>(q: Q) => ({
  ...q,
  ...(q.status && { isActive: q.status === "active" }),
  ...(q.sort && { sortBy: q.sort === "price" ? "pricePerKg" : "name", order: "asc" as const }),
});

export interface ListQuery {
  page: number;
  limit: number;
  search?: string;
  sortBy?: string;
  order: "asc" | "desc";
}

export const searchRegex = (term: string) => new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

export const paging = ({ page, limit, sortBy, order }: ListQuery) => {
  const direction: 1 | -1 = order === "asc" ? 1 : -1;
  return { skip: (page - 1) * limit, limit, sort: { [sortBy ?? "createdAt"]: direction, _id: direction } };
};

export const pageInfo = ({ page, limit }: ListQuery, total: number) => ({
  total, page, limit, totalPages: Math.ceil(total / limit),
});
