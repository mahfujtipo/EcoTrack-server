import { CollectionRequest, Payment } from "../../models/index.js";
import { REQUEST_STATUSES } from "../../types/index.js";
import { presentRequests, type StoredRequest } from "../requests/request.presenter.js";
import type { Scope } from "../requests/request.query.js";

const count = (match: object) => [{ $match: match }, { $count: "n" }];
const n = (rows: { n: number }[] | undefined) => rows?.[0]?.n ?? 0;
const round = (value: number, places: number) => Number(value.toFixed(places));

export async function collectionStats(scope: Scope) {
  const [result] = await CollectionRequest.aggregate([
    { $match: scope },
    {
      $facet: {
        total: [{ $count: "n" }],
        pending: count({ status: "REQUESTED" }),
        assignedNew: count({ status: "APPROVED" }),
        scheduled: count({ status: "SCHEDULED" }),
        collected: count({ collectionDate: { $exists: true } }),
        completed: count({ status: "COMPLETED" }),
        statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        categories: [
          { $unwind: "$items" },
          {
            $group: {
              _id: "$items.categoryId",
              name: { $last: "$items.name" },
              requests: { $sum: 1 },
              weight: { $sum: { $ifNull: ["$items.actualWeight", 0] } },
            },
          },
          { $sort: { name: 1 } },
        ],
        monthly: [
          { $match: { collectionDate: { $exists: true } } },
          { $unwind: "$items" },
          {
            $group: {
              _id: { $dateToString: { format: "%Y-%m", date: "$collectionDate", timezone: process.env.BUSINESS_TIMEZONE || "Asia/Dhaka" } },
              weight: { $sum: "$items.actualWeight" },
              requests: { $addToSet: "$_id" },
            },
          },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]);
  const categories = result.categories as { _id: unknown; name: string; requests: number; weight: number }[];
  return {
    totalRequests: n(result.total),
    // names read by the frontend dashboards
    total: n(result.total),
    pending: n(result.pending),
    new: n(result.assignedNew),
    scheduled: n(result.scheduled),
    collected: n(result.collected),
    completed: n(result.completed),
    totalWeight: round(categories.reduce((sum, c) => sum + c.weight, 0), 3),
    byStatus: (result.statuses as { _id: string; count: number }[]).map((s) => ({ label: s._id, value: s.count })),
    byCategory: categories.map((c) => ({ label: c.name, value: round(c.weight, 3) })),
    pendingRequests: n(result.pending),
    newAssignedRequests: n(result.assignedNew),
    scheduledPickups: n(result.scheduled),
    collectedRequests: n(result.collected),
    completedRequests: n(result.completed),
    totalWasteCollected: round(categories.reduce((sum, c) => sum + c.weight, 0), 3),
    statusOverview: REQUEST_STATUSES.map((status) => ({
      status,
      count: (result.statuses as { _id: string; count: number }[]).find((s) => s._id === status)?.count ?? 0,
    })),
    categoryDistribution: categories.map((c) => ({
      categoryId: String(c._id), name: c.name, requests: c.requests, weight: round(c.weight, 3),
    })),
    monthlyCollections: (result.monthly as { _id: string; weight: number; requests: unknown[] }[]).map((m) => ({
      month: m._id, weight: round(m.weight, 3), requests: m.requests.length,
    })),
  };
}

export async function customerDashboard(customerId: string) {
  const [stats, paid, recentRequests] = await Promise.all([
    collectionStats({ customerId }),
    Payment.aggregate([{ $match: { customerId, status: "PAID" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
    CollectionRequest.find({ customerId }).sort({ createdAt: -1 }).limit(5).lean(),
  ]);
  return {
    ...stats,
    totalAmountPaid: round(paid[0]?.total ?? 0, 2),
    totalPaid: round(paid[0]?.total ?? 0, 2),
    recent: await presentRequests(recentRequests as unknown as StoredRequest[]),
    recentRequests: await presentRequests(recentRequests as unknown as StoredRequest[]),
  };
}
