/** Platform-wide statistics, all computed by MongoDB from stored records. */
import type { PipelineStage } from "mongoose";
import { getDb } from "../../config/database.js";
import { getEnv } from "../../config/env.js";
import { CollectionRequest, Payment, RecyclingCenter } from "../../models/index.js";
import { REQUEST_STATUSES } from "../../types/index.js";
import { instantRange } from "../../utils/date-range.js";

export interface DateRange { from?: string; to?: string }

const round = (value: number, places = 3) => Number(value.toFixed(places));

/** `$match` for a timestamp field, optionally requiring that the field exists. */
const within = (field: string, { from, to }: DateRange, required = false): PipelineStage.Match => {
  const range = instantRange(from, to);
  return { $match: range ? { [field]: range } : required ? { [field]: { $type: "date" } } : {} };
};

const month = (field: string) => ({
  $dateToString: { format: "%Y-%m", date: field, timezone: getEnv().BUSINESS_TIMEZONE },
});

/** Adds empty months so a chart has no holes (at most the latest 120). */
function fillMonths<T extends object>(rows: (T & { month: string })[], zero: T, { from, to }: DateRange) {
  const first = from?.slice(0, 7) ?? rows[0]?.month;
  const last = to?.slice(0, 7) ?? rows.at(-1)?.month;
  if (!first || !last || rows.length === 0) return rows;
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
  const result = [];
  for (let i = Math.max(index(first), index(last) - 119); i <= index(last); i++) {
    const key = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
    result.push(byMonth.get(key) ?? { month: key, ...zero });
  }
  return result;
}

async function userCounts() {
  const users = getDb().collection(getEnv().AUTH_USER_COLLECTION);
  const [totalCustomers, totalOperators] = await Promise.all([
    // A record without a role is a customer, matching the authorization rule.
    users.countDocuments({ role: { $nin: [/^admin$/i, /^operator$/i] } }),
    users.countDocuments({ role: /^operator$/i }),
  ]);
  return { totalCustomers, totalOperators };
}

async function requestStatistics(range: DateRange) {
  const [result] = await CollectionRequest.aggregate([
    within("createdAt", range),
    {
      $facet: {
        statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        monthly: [{ $group: { _id: month("$createdAt"), requests: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      },
    },
  ]);
  const counts = new Map((result.statuses as { _id: string; count: number }[]).map((s) => [s._id, s.count]));
  return {
    statusDistribution: REQUEST_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 })),
    monthlyRequests: fillMonths(
      (result.monthly as { _id: string; requests: number }[]).map((m) => ({ month: m._id, requests: m.requests })),
      { requests: 0 }, range),
  };
}

/** Actual weights only, dated by collection. */
async function collectionStatistics(range: DateRange) {
  const [result] = await CollectionRequest.aggregate([
    within("collectionDate", range, true),
    { $unwind: "$items" },
    {
      $facet: {
        categories: [
          {
            $group: {
              _id: "$items.categoryId", name: { $last: "$items.name" },
              weight: { $sum: "$items.actualWeight" }, requests: { $sum: 1 },
            },
          },
          { $sort: { weight: -1, name: 1 } },
        ],
        monthly: [
          {
            $group: {
              _id: month("$collectionDate"),
              weight: { $sum: "$items.actualWeight" }, requests: { $addToSet: "$_id" },
            },
          },
          { $sort: { _id: 1 } },
        ],
        areas: [
          {
            $group: {
              _id: "$areaId", name: { $last: "$areaName" }, city: { $last: "$city" },
              weight: { $sum: "$items.actualWeight" }, requests: { $addToSet: "$_id" },
            },
          },
          { $sort: { weight: -1, name: 1 } },
        ],
      },
    },
  ]);
  const categories = (result.categories as { _id: unknown; name: string; weight: number; requests: number }[])
    .map((c) => ({ categoryId: String(c._id), name: c.name, weight: round(c.weight), requests: c.requests }));
  return {
    totalWasteCollected: round(categories.reduce((sum, c) => sum + c.weight, 0)),
    categoryDistribution: categories,
    monthlyCollections: fillMonths(
      (result.monthly as { _id: string; weight: number; requests: unknown[] }[])
        .map((m) => ({ month: m._id, weight: round(m.weight), requests: m.requests.length })),
      { weight: 0, requests: 0 }, range),
    areaStatistics: (result.areas as { _id: unknown; name: string; city: string; weight: number; requests: unknown[] }[])
      .map((a) => ({ areaId: String(a._id), name: a.name, city: a.city, weight: round(a.weight), requests: a.requests.length })),
  };
}

/** PROCESSED records only: pending quantities are not recycled waste. */
async function recyclingStatistics(range: DateRange) {
  const sums = {
    recyclableWeight: { $sum: "$items.recyclableWeight" },
    nonRecyclableWeight: { $sum: "$items.nonRecyclableWeight" },
    records: { $sum: 1 },
  };
  const [result] = await CollectionRequest.aggregate([
    { $match: { "items.processingStatus": "PROCESSED" } },
    { $unwind: "$items" },
    { $match: { "items.processingStatus": "PROCESSED" } },
    within("items.processedAt", range),
    {
      $facet: {
        totals: [{ $group: { _id: null, ...sums } }],
        centers: [
          { $match: { "items.centerId": { $ne: null } } },
          { $group: { _id: "$items.centerId", ...sums } },
          { $lookup: { from: RecyclingCenter.collection.name, localField: "_id", foreignField: "_id", as: "center" } },
          { $sort: { recyclableWeight: -1 } },
        ],
      },
    },
  ]);
  interface Row { _id: unknown; recyclableWeight: number; nonRecyclableWeight: number; records: number; center?: { name: string }[] }
  const totals = (result.totals as Row[])[0];
  return {
    recycling: { recyclable: round(totals?.recyclableWeight ?? 0), nonRecyclable: round(totals?.nonRecyclableWeight ?? 0) },
    recyclingCenterPerformance: (result.centers as Row[]).map((c) => ({
      centerId: String(c._id),
      name: c.center?.[0]?.name ?? "Removed center",
      totalWeight: round(c.recyclableWeight + c.nonRecyclableWeight),
      recyclableWeight: round(c.recyclableWeight),
      nonRecyclableWeight: round(c.nonRecyclableWeight),
      records: c.records,
    })),
  };
}

/** Verified payments only, dated by the time they were confirmed. */
async function revenueStatistics(range: DateRange) {
  const rows = await Payment.aggregate<{ _id: string; revenue: number; payments: number }>([
    { $match: { status: "PAID" } },
    within("paidAt", range),
    { $group: { _id: month("$paidAt"), revenue: { $sum: "$amount" }, payments: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  return {
    totalRevenue: round(rows.reduce((sum, r) => sum + r.revenue, 0), 2),
    monthlyRevenue: fillMonths(
      rows.map((r) => ({ month: r._id, revenue: round(r.revenue, 2), payments: r.payments })),
      { revenue: 0, payments: 0 }, range),
  };
}

export async function adminDashboard(range: DateRange) {
  const [users, requests, collections, recycling, revenue] = await Promise.all([
    userCounts(), requestStatistics(range), collectionStatistics(range), recyclingStatistics(range), revenueStatistics(range),
  ]);
  const count = (status: string) => requests.statusDistribution.find((s) => s.status === status)!.count;
  const totalRequests = requests.statusDistribution.reduce((sum, s) => sum + s.count, 0);
  const months = [...new Set([...requests.monthlyRequests.map((m) => m.month), ...revenue.monthlyRevenue.map((m) => m.month)])].sort();
  return {
    // flat fields read by the frontend overview page
    customers: users.totalCustomers,
    operators: users.totalOperators,
    requests: totalRequests,
    pending: count("REQUESTED"),
    scheduled: count("SCHEDULED"),
    completed: count("COMPLETED"),
    totalWeight: collections.totalWasteCollected,
    recycledWeight: recycling.recycling.recyclable,
    revenue: revenue.totalRevenue,
    monthly: months.map((month) => ({
      month,
      requests: requests.monthlyRequests.find((m) => m.month === month)?.requests ?? 0,
      revenue: revenue.monthlyRevenue.find((m) => m.month === month)?.revenue ?? 0,
    })),
    categories: collections.categoryDistribution.map((c) => ({ label: c.name, value: c.weight })),
    recycling: [
      { label: "Recyclable", value: recycling.recycling.recyclable },
      { label: "Non-recyclable", value: recycling.recycling.nonRecyclable },
    ],
    statuses: requests.statusDistribution.filter((s) => s.count > 0).map((s) => ({ label: s.status, value: s.count })),
    currency: getEnv().PAYMENT_CURRENCY.toUpperCase(),
    summary: {
      ...users,
      totalRequests: requests.statusDistribution.reduce((sum, s) => sum + s.count, 0),
      pendingRequests: count("REQUESTED"),
      scheduledPickups: count("SCHEDULED"),
      completedRequests: count("COMPLETED"),
      totalWasteCollected: collections.totalWasteCollected,
      totalRecycledWaste: recycling.recycling.recyclable,
      totalRevenue: revenue.totalRevenue,
    },
    charts: {
      monthlyRequests: requests.monthlyRequests,
      monthlyRevenue: revenue.monthlyRevenue,
      categoryDistribution: collections.categoryDistribution,
      recycling: recycling.recycling,
      statusDistribution: requests.statusDistribution,
    },
    monthlyCollections: collections.monthlyCollections,
    areaStatistics: collections.areaStatistics,
    recyclingCenterPerformance: recycling.recyclingCenterPerformance,
  };
}
