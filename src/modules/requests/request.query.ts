/** Read side. Every function takes a scope that is applied inside the database query. */
import { CollectionRequest, Payment } from "../../models/index.js";
import { ApiError } from "../../utils/api-error.js";
import { calendarRange, instantRange } from "../../utils/date-range.js";
import { pageInfo, paging, searchRegex } from "../../utils/pagination.js";
import { presentRequest, presentRequests, recyclingRecords, type StoredRequest } from "./request.presenter.js";
import type { RequestListQuery } from "./request.schema.js";

export type Scope = { customerId?: string; operatorId?: string };

export async function listRequests(scope: Scope, query: RequestListQuery, searchCustomer = false) {
  const term = query.search ? searchRegex(query.search) : undefined;
  const created = instantRange(query.from, query.to);
  const pickup = calendarRange(query.pickupFrom, query.pickupTo);
  const where = {
    ...(created && { createdAt: created }),
    ...(pickup && {
      $and: [{ $or: [
        { scheduledDate: pickup },
        { scheduledDate: null, preferredDate: pickup },
      ] }],
    }),
    ...(query.status && { status: query.status }),
    ...(query.paymentStatus && { paymentStatus: query.paymentStatus }),
    ...(query.areaId && { areaId: query.areaId }),
    ...(term && (searchCustomer
      ? { $or: [{ requestNumber: term }, { "customerSnapshot.name": term }] }
      : { requestNumber: term })),
    ...scope, // last, so no filter can override ownership
  };
  const sortBy = { estimatedTotalFee: "estimatedFee", finalTotalFee: "finalFee" }[query.sortBy as string] ?? query.sortBy;
  const { skip, limit, sort } = paging({ ...query, sortBy, ...(query.sort && { order: query.sort === "oldest" ? "asc" as const : "desc" as const }) });
  const [data, total] = await Promise.all([
    CollectionRequest.find(where).sort(sort).skip(skip).limit(limit).lean(),
    CollectionRequest.countDocuments(where),
  ]);
  return { data: await presentRequests(data as unknown as StoredRequest[]), pagination: pageInfo(query, total) };
}

export async function getRequest(id: string, scope: Scope, { withPayment = false } = {}) {
  const request = await CollectionRequest.findOne({ _id: id, ...scope }).lean();
  if (!request) throw new ApiError(404, "Request not found");

  const stored = request as unknown as StoredRequest;
  const [view, payment] = await Promise.all([
    presentRequest(stored),
    withPayment ? Payment.findOne({ requestId: request._id }).sort({ createdAt: -1 }).lean() : null,
  ]);
  return {
    ...view,
    timeline: request.timeline.map(({ status, at }) => ({ status, at })),
    recyclingRecords: recyclingRecords(stored),
    ...(payment && {
      payment: {
        transactionId: payment.transactionId ?? "",
        method: payment.method,
        status: payment.status,
        createdAt: payment.createdAt,
      },
    }),
  };
}
