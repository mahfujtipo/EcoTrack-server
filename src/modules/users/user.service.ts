import { ObjectId, type Document, type WithId } from "mongodb";
import { getDb } from "../../config/database.js";
import { getEnv } from "../../config/env.js";
import { ROLES, type AuthUser, type UserRole } from "../../types/index.js";
import { ApiError } from "../../utils/api-error.js";

const users = () => getDb().collection(getEnv().AUTH_USER_COLLECTION);

// Better Auth stores _id as ObjectId by default; string ids are used if generateId is customised.
const idFilter = (id: string) => ({
  _id: { $in: ObjectId.isValid(id) ? [new ObjectId(id), id] : [id] } as never,
});

function toRole(value: unknown): UserRole {
  // Records without a role are ordinary customers (least privilege).
  if (value === undefined || value === null || value === "") return "customer";
  const role = String(value).toLowerCase() as UserRole;
  if (!ROLES.includes(role)) throw new ApiError(403, "Account has an unrecognised role");
  return role;
}

/** Explicit field selection: nothing else from the auth record ever leaves the server. */
const toAuthUser = (doc: WithId<Document>): AuthUser => ({
  _id: String(doc._id),
  name: doc.name ?? "",
  email: doc.email,
  image: doc.image ?? null,
  phone: doc.phone ?? null,
  role: toRole(doc.role),
  isBlocked: doc.isBlocked === true,
  createdAt: doc.createdAt ?? null,
  updatedAt: doc.updatedAt ?? null,
});

export async function findUserById(id: string): Promise<AuthUser | null> {
  const doc = await users().findOne(idFilter(id));
  return doc ? toAuthUser(doc) : null;
}

export async function updateProfile(
  id: string,
  changes: { name?: string; phone?: string; image?: string | null; isBlocked?: boolean },
): Promise<AuthUser> {
  const doc = await users().findOneAndUpdate(
    idFilter(id),
    { $set: { ...changes, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!doc) throw new ApiError(404, "User not found");
  return toAuthUser(doc);
}
