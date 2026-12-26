import { CollectionRequest, WasteCategory } from "../../models/index.js";
import { ApiError } from "../../utils/api-error.js";
import { pageInfo, paging, searchRegex, type ListQuery } from "../../utils/pagination.js";

export interface CategoryInput {
  name: string; description: string; image: string; examples: string[]; pricePerKg: number; isActive: boolean;
}

export const listActive = () => WasteCategory.find({ isActive: true }).sort({ name: 1 }).lean();

export async function listAll(query: ListQuery & { isActive?: boolean }) {
  const where = {
    ...(query.isActive !== undefined && { isActive: query.isActive }),
    ...(query.search && { name: searchRegex(query.search) }),
  };
  const { skip, limit, sort } = paging(query);
  const [data, total] = await Promise.all([
    WasteCategory.find(where).sort(sort).skip(skip).limit(limit).lean(),
    WasteCategory.countDocuments(where),
  ]);
  return { data, pagination: pageInfo(query, total) };
}

async function uniqueSlug(name: string) {
  const base = name.toLowerCase().normalize().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "category";
  let slug = base;
  for (let n = 2; await WasteCategory.exists({ slug }); n++) slug = `${base}-${n}`;
  return slug;
}

export const create = async (input: CategoryInput) =>
  WasteCategory.create({ ...input, slug: await uniqueSlug(input.name) });

export async function update(id: string, changes: Partial<CategoryInput>) {
  const doc = await WasteCategory.findByIdAndUpdate(id, changes, { returnDocument: "after", runValidators: true }).lean();
  if (!doc) throw new ApiError(404, "Category not found");
  return doc;
}

/** Used categories cannot be deleted; the Admin deactivates them, as the delete dialog explains. */
export async function remove(id: string) {
  if (await CollectionRequest.exists({ "items.categoryId": id })) {
    throw new ApiError(409, "This category has collection records. Deactivate it instead.");
  }
  if (!(await WasteCategory.findByIdAndDelete(id))) throw new ApiError(404, "Category not found");
}
