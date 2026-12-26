import type { ClientSession, Types } from "mongoose";
import { getDb } from "../../config/database.js";
import { getEnv } from "../../config/env.js";
import { Notification } from "../../models/index.js";
import { ApiError } from "../../utils/api-error.js";
import { pageInfo, paging, type ListQuery } from "../../utils/pagination.js";

export type NotificationType =
  | "REQUEST_CREATED" | "REQUEST_APPROVED" | "REQUEST_REJECTED" | "OPERATOR_ASSIGNED" | "OPERATOR_UNASSIGNED"
  | "PICKUP_SCHEDULED" | "WASTE_COLLECTED" | "FINAL_FEE_READY" | "PAYMENT_COMPLETED"
  | "RECYCLING_COMPLETED" | "REQUEST_CANCELLED";

export async function notify(
  session: ClientSession,
  userIds: (string | null | undefined)[],
  content: { type: NotificationType; title: string; message: string; requestId?: Types.ObjectId },
) {
  const unique = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return;
  await Notification.insertMany(unique.map((userId) => ({ userId, ...content })), { session });
}

export async function adminIds(): Promise<string[]> {
  const admins = await getDb()
    .collection(getEnv().AUTH_USER_COLLECTION)
    .find({ role: { $regex: /^admin$/i }, isBlocked: { $ne: true } }, { projection: { _id: 1 } })
    .toArray();
  return admins.map((a) => String(a._id));
}

export async function listNotifications(userId: string, query: ListQuery) {
  const { skip, limit } = paging(query);
  const [items, total, unreadCount] = await Promise.all([
    Notification.find({ userId }).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments({ userId }),
    Notification.countDocuments({ userId, isRead: false }),
  ]);
  return { items, unreadCount, pagination: pageInfo(query, total) };
}

export async function markAllRead(userId: string) {
  return (await Notification.updateMany({ userId, isRead: false }, { isRead: true })).modifiedCount;
}

export async function markRead(userId: string, id: string) {
  const item = await Notification.findOneAndUpdate(
    { _id: id, userId }, { isRead: true }, { returnDocument: "after" },
  ).lean();
  if (!item) throw new ApiError(404, "Notification not found");
  return item;
}
