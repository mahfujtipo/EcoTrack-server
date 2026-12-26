/** Read side. Every query includes the customer id. */
import { CollectionRequest, Payment } from "../../models/index.js";
import type { PaymentStatus } from "../../types/index.js";
import { ApiError } from "../../utils/api-error.js";
import { pageInfo, paging, searchRegex, type ListQuery } from "../../utils/pagination.js";

export async function paymentStatus(customerId: string, lookup: { requestId?: string; sessionId?: string }) {
  const payment = await Payment.findOne({
    customerId,
    ...(lookup.requestId && { requestId: lookup.requestId }),
    ...(lookup.sessionId && { gatewayReference: lookup.sessionId }),
  }).sort({ createdAt: -1 }).lean();
  if (!payment) throw new ApiError(404, "Payment not found");
  const request = await CollectionRequest.findOne({ _id: payment.requestId, customerId })
    .select("requestNumber status paymentStatus").lean();
  return {
    requestId: payment.requestId,
    requestNumber: request?.requestNumber,
    requestStatus: request?.status,
    paymentStatus: request?.paymentStatus,
    amount: payment.amount,
    currency: payment.currency,
    transactionId: payment.transactionId ?? null,
    paidAt: payment.paidAt ?? null,
  };
}

export async function listCustomerPayments(customerId: string, query: ListQuery & { status?: PaymentStatus; sort?: "newest" | "oldest" }) {
  const where = {
    ...(query.status && { status: query.status }),
    ...(query.search && { $or: [{ transactionId: searchRegex(query.search) }, { requestNumber: searchRegex(query.search) }] }),
    customerId,
  };
  const { skip, limit, sort } = paging({ ...query, ...(query.sort && { order: query.sort === "oldest" ? "asc" as const : "desc" as const }) });
  const [docs, total] = await Promise.all([
    Payment.find(where).select("-gatewayResponse -checkoutUrl")
      .populate("requestId", "requestNumber").sort(sort).skip(skip).limit(limit).lean(),
    Payment.countDocuments(where),
  ]);
  const data = docs.map((p) => {
    const request = p.requestId as unknown as { _id: unknown; requestNumber: string } | null;
    return { ...p, requestId: request?._id ?? null, requestNumber: p.requestNumber ?? request?.requestNumber ?? null };
  });
  return { data, pagination: pageInfo(query, total) };
}
