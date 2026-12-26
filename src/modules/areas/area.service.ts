import { CollectionRequest, ServiceArea } from "../../models/index.js";
import { ApiError } from "../../utils/api-error.js";
import { pageInfo, paging, searchRegex, type ListQuery } from "../../utils/pagination.js";

export interface AreaInput { name: string; city: string; district?: string; description?: string; isActive: boolean }

export const listActiveAreas = () => ServiceArea.find({ isActive: true })
  .select("_id name city isActive")
  .sort({ name: 1 })
  .lean();

export async function listAreas(query: ListQuery & { isActive?: boolean }) {
  const where = {
    ...(query.isActive !== undefined && { isActive: query.isActive }),
    ...(query.search && { $or: ["name", "city", "district"].map((f) => ({ [f]: searchRegex(query.search!) })) }),
  };
  const { skip, limit, sort } = paging(query);
  const [data, total] = await Promise.all([
    ServiceArea.find(where).sort(sort).skip(skip).limit(limit).lean(),
    ServiceArea.countDocuments(where),
  ]);
  return { data, pagination: pageInfo(query, total) };
}

export const createArea = (input: AreaInput) => ServiceArea.create(input);

export async function updateArea(id: string, changes: Partial<AreaInput>) {
  const area = await ServiceArea.findByIdAndUpdate(id, changes, { returnDocument: "after", runValidators: true }).lean();
  if (!area) throw new ApiError(404, "Service area not found");
  return area;
}

export async function removeArea(id: string) {
  if (await CollectionRequest.exists({ areaId: id })) {
    throw new ApiError(409, "This area has collection requests. Deactivate it instead.");
  }
  if (!(await ServiceArea.findByIdAndDelete(id))) throw new ApiError(404, "Service area not found");
}
