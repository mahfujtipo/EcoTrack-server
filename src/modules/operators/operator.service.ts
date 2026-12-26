import { APIError } from "better-auth/api";
import { ObjectId } from "mongodb";
import { getDb } from "../../config/database.js";
import { getEnv } from "../../config/env.js";
import { CollectionRequest } from "../../models/index.js";
import { ApiError } from "../../utils/api-error.js";
import { pageInfo, paging, searchRegex, type ListQuery } from "../../utils/pagination.js";
import { provisionAccount } from "../auth/provisioning.js";
import { collectionStats } from "../dashboard/dashboard.service.js";
import { findUserById, updateProfile } from "../users/user.service.js";

export interface NewOperator { name: string; email: string; phone: string; password: string; isActive: boolean }
export interface OperatorChanges { name?: string; phone?: string; isActive?: boolean; isBlocked?: boolean }

const users = () => getDb().collection(getEnv().AUTH_USER_COLLECTION);
const endSessions = (id: string) => getDb().collection("session").deleteMany({ userId: new ObjectId(id) });
const withActive = <T extends { isBlocked: boolean }>(user: T) => ({ ...user, isActive: !user.isBlocked });

async function assignmentCounts(operatorIds: string[]) {
  const rows = await CollectionRequest.aggregate<{ _id: string; assigned: number; completed: number }>([
    { $match: { operatorId: { $in: operatorIds } } },
    {
      $group: {
        _id: "$operatorId",
        assigned: { $sum: 1 },
        completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
      },
    },
  ]);
  return new Map(rows.map((r) => [r._id, r]));
}

async function findOperator(id: string) {
  const user = await findUserById(id);
  if (!user || user.role !== "operator") throw new ApiError(404, "Operator not found");
  return user;
}

export async function listOperators(query: ListQuery & { isBlocked?: boolean }) {
  const where = {
    role: { $regex: /^operator$/i },
    ...(query.isBlocked !== undefined && { isBlocked: query.isBlocked ? true : { $ne: true } }),
    ...(query.search && { $or: ["name", "email", "phone"].map((f) => ({ [f]: searchRegex(query.search!) })) }),
  };
  const { skip, limit, sort } = paging(query);
  const [docs, total] = await Promise.all([
    users().find(where, { projection: { name: 1, email: 1, phone: 1, image: 1, isBlocked: 1, createdAt: 1 } })
      .sort(sort).skip(skip).limit(limit).toArray(),
    users().countDocuments(where),
  ]);
  const counts = await assignmentCounts(docs.map((d) => String(d._id)));
  const data = docs.map((d) => {
    const _id = String(d._id);
    return {
      ...d,
      ...withActive({ isBlocked: d.isBlocked === true }),
      _id,
      role: "operator",
      assignedCount: counts.get(_id)?.assigned ?? 0,
      completedCount: counts.get(_id)?.completed ?? 0,
    };
  });
  return { data, pagination: pageInfo(query, total) };
}

export async function createOperator({ isActive, ...account }: NewOperator) {
  // Checked here: Better Auth may answer a duplicate sign-up with a placeholder instead of an error.
  if (await users().findOne({ email: account.email })) {
    throw new ApiError(409, "An account with this email already exists");
  }
  try {
    const id = await provisionAccount({ ...account, role: "operator" });
    if (!isActive) await updateProfile(id, { isBlocked: true });
    return withActive((await findUserById(id))!);
  } catch (error) {
    if (error instanceof APIError) throw new ApiError(400, error.body?.message ?? "Could not create the account");
    throw error;
  }
}

export async function operatorDetail(id: string) {
  const operator = await findOperator(id);
  const [statistics, requests] = await Promise.all([
    collectionStats({ operatorId: operator._id }),
    CollectionRequest.find({ operatorId: operator._id }).sort({ createdAt: -1 }).limit(50)
      .select("requestNumber status").lean(),
  ]);
  // Shape read by the Detail component in admin/operators/page.tsx.
  return {
    ...withActive(operator),
    stats: {
      assigned: statistics.totalRequests,
      completed: statistics.completedRequests,
      totalWeight: statistics.totalWasteCollected,
    },
    requests,
  };
}

export async function updateOperator(id: string, { isActive, ...changes }: OperatorChanges) {
  const operator = await findOperator(id);
  if (isActive !== undefined) changes.isBlocked = !isActive;
  const updated = await updateProfile(operator._id, changes);
  if (changes.isBlocked === true) await endSessions(operator._id);
  return withActive(updated);
}

export async function removeOperator(id: string) {
  const operator = await findOperator(id);
  const inUse = await CollectionRequest.exists({
    $or: [{ operatorId: operator._id }, { "timeline.by": operator._id }],
  });
  if (inUse) throw new ApiError(409, "This Operator has collection records. Deactivate the account instead.");
  await endSessions(operator._id);
  await getDb().collection("account").deleteMany({ userId: new ObjectId(operator._id) });
  await users().deleteOne({ _id: new ObjectId(operator._id) });
}
