/**
 * Write side. Each state change is a conditional update inside a transaction, so concurrent
 * or retried calls cannot apply twice or create duplicate notifications.
 */
import { randomBytes } from "node:crypto";
import type { ClientSession, UpdateQuery } from "mongoose";
import { CollectionRequest, RecyclingCenter, ServiceArea, WasteCategory } from "../../models/index.js";
import type { CollectionRequestData } from "../../models/collection-request.model.js";
import type { AuthUser, RequestStatus } from "../../types/index.js";
import { ApiError } from "../../utils/api-error.js";
import { feeInMinorUnits, sumKg, toGrams, toMajor } from "../../utils/money.js";
import { assertTransition, BEFORE_COLLECTION } from "../../utils/status.js";
import { inTransaction } from "../../utils/transaction.js";
import { today } from "../../utils/validation.js";
import { adminIds, notify } from "../notifications/notification.service.js";
import { findUserById } from "../users/user.service.js";
import type { Scope } from "./request.query.js";
import type { CollectionInput, CreateRequestInput, RecyclingInput } from "./request.schema.js";

async function load(session: ClientSession, id: string, scope: Scope = {}) {
  const doc = await CollectionRequest.findOne({ _id: id, ...scope }).session(session).lean();
  if (!doc) throw new ApiError(404, "Request not found");
  return doc;
}
type Loaded = Awaited<ReturnType<typeof load>>;

/** Applies changes only if the status is still what was just read. */
async function apply(session: ClientSession, current: Loaded, changes: UpdateQuery<CollectionRequestData>) {
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: current._id, status: current.status }, changes, { returnDocument: "after", session },
  ).lean();
  if (!updated) throw new ApiError(409, "The request changed. Reload and try again.");
  return updated;
}

const history = (by: string, ...statuses: RequestStatus[]) =>
  ({ timeline: { $each: statuses.map((status) => ({ status, at: new Date(), by })) } });

const newRequestNumber = () => `ECO-${today().replaceAll("-", "")}-${randomBytes(4).toString("hex").toUpperCase()}`;

export function createRequest(customer: AuthUser, input: CreateRequestInput) {
  return inTransaction(async (session) => {
    const categories = await WasteCategory.find({ _id: { $in: input.items.map((i) => i.categoryId) }, isActive: true })
      .session(session).lean();
    const byId = new Map(categories.map((c) => [String(c._id), c]));
    const area = await ServiceArea.findOne({ _id: input.pickup.areaId, isActive: true }).session(session).lean();
    if (!area) throw new ApiError(400, "The selected service area is not available");

    let totalMinor = 0;
    const items = input.items.map((item) => {
      const category = byId.get(item.categoryId.toLowerCase());
      if (!category) throw new ApiError(400, "A selected waste category is not available");
      const minor = feeInMinorUnits(item.estimatedWeight, category.pricePerKg);
      totalMinor += minor;
      const { wasteImageUrl, ...rest } = item;
      return { ...rest, image: wasteImageUrl, name: category.name, unitPrice: category.pricePerKg, estimatedFee: toMajor(minor) };
    });

    const [created] = await CollectionRequest.create([{
      requestNumber: newRequestNumber(),
      customerId: customer._id,
      customerSnapshot: { name: customer.name, email: customer.email, phone: customer.phone },
      status: "REQUESTED",
      paymentStatus: "UNPAID",
      timeline: [{ status: "REQUESTED", at: new Date(), by: customer._id }],
      items,
      areaId: area._id,
      areaName: area.name,
      city: area.city,
      address: input.pickup.address,
      preferredDate: input.pickup.preferredDate,
      timeSlot: input.pickup.preferredTimeSlot,
      instructions: input.pickup.instructions,
      estimatedFee: toMajor(totalMinor),
    }], { session });

    await notify(session, await adminIds(), {
      type: "REQUEST_CREATED", title: "New collection request",
      message: `${customer.name} submitted request ${created!.requestNumber}.`, requestId: created!._id,
    });
    return created!.toObject();
  });
}

export function cancelRequest(id: string, actor: AuthUser, scope: Scope, reason?: string) {
  return inTransaction(async (session) => {
    const current = await load(session, id, scope);
    assertTransition(current.status, "CANCELLED");
    const updated = await apply(session, current, {
      $set: { status: "CANCELLED", ...(reason && { cancellationReason: reason }) },
      $push: history(actor._id, "CANCELLED"),
    });
    const recipients = actor.role === "admin"
      ? [current.customerId, current.operatorId]
      : [...(await adminIds()), current.operatorId];
    await notify(session, recipients, {
      type: "REQUEST_CANCELLED", title: "Request cancelled",
      message: `Request ${current.requestNumber} was cancelled.`, requestId: current._id,
    });
    return updated;
  });
}

export function rejectRequest(id: string, admin: AuthUser, reason: string) {
  return inTransaction(async (session) => {
    const current = await load(session, id);
    assertTransition(current.status, "REJECTED");
    const updated = await apply(session, current, {
      $set: { status: "REJECTED", rejectionReason: reason }, $push: history(admin._id, "REJECTED"),
    });
    await notify(session, [current.customerId], {
      type: "REQUEST_REJECTED", title: "Request rejected",
      message: `Request ${current.requestNumber} was rejected: ${reason}`, requestId: current._id,
    });
    if (current.operatorId) {
      await notify(session, [current.operatorId], {
        type: "OPERATOR_UNASSIGNED", title: "Assignment withdrawn",
        message: `Request ${current.requestNumber} was rejected.`, requestId: current._id,
      });
    }
    return updated;
  });
}

/** Approves a new request, or reassigns one that has not been collected yet. */
export async function assignOperator(id: string, admin: AuthUser, operatorId: string) {
  const operator = await findUserById(operatorId);
  if (!operator || operator.role !== "operator" || operator.isBlocked) {
    throw new ApiError(400, "Select an active Operator");
  }
  return inTransaction(async (session) => {
    const current = await load(session, id);
    if (!(BEFORE_COLLECTION as readonly string[]).includes(current.status)) {
      throw new ApiError(409, `An Operator cannot be assigned to a ${current.status} request`);
    }
    if (current.operatorId === operator._id) return current; // retry: nothing to do

    const approving = current.status === "REQUESTED";
    const updated = await apply(session, current, approving
      ? { $set: { operatorId: operator._id, status: "APPROVED", approvedAt: new Date() }, $push: history(admin._id, "APPROVED") }
      : { $set: { operatorId: operator._id } });

    const about = { requestId: current._id };
    if (approving) {
      await notify(session, [current.customerId], {
        ...about, type: "REQUEST_APPROVED", title: "Request approved",
        message: `Request ${current.requestNumber} was approved and an Operator was assigned.`,
      });
    }
    await notify(session, [operator._id], {
      ...about, type: "OPERATOR_ASSIGNED", title: "New assignment",
      message: `Request ${current.requestNumber} was assigned to you.`,
    });
    if (current.operatorId) {
      await notify(session, [current.operatorId], {
        type: "OPERATOR_UNASSIGNED", title: "Request reassigned",
        message: `Request ${current.requestNumber} is no longer assigned to you.`,
      });
    }
    return updated;
  });
}

export function schedulePickup(id: string, operator: AuthUser, date: Date, slot: string) {
  return inTransaction(async (session) => {
    const current = await load(session, id, { operatorId: operator._id });
    const rescheduling = current.status === "SCHEDULED";
    if (!rescheduling) assertTransition(current.status, "SCHEDULED");
    if (rescheduling && current.scheduledDate?.getTime() === date.getTime()
      && current.scheduledSlot === slot) return current;

    const updated = await apply(session, current, {
      $set: { status: "SCHEDULED", scheduledDate: date, scheduledSlot: slot },
      ...(!rescheduling && { $push: history(operator._id, "SCHEDULED") }),
    });
    await notify(session, [current.customerId], {
      type: "PICKUP_SCHEDULED", title: rescheduling ? "Pickup rescheduled" : "Pickup scheduled",
      message: `Pickup for ${current.requestNumber} is set for ${date.toISOString().slice(0, 10)}, ${slot}.`,
      requestId: current._id,
    });
    return updated;
  });
}

export function recordCollection(id: string, operator: AuthUser, input: CollectionInput) {
  return inTransaction(async (session) => {
    const current = await load(session, id, { operatorId: operator._id });
    assertTransition(current.status, "COLLECTED");

    const weights = new Map(input.items.map((i) => [i.categoryId.toLowerCase(), i.actualWeight]));
    let totalMinor = 0;
    const items = current.items.map((item) => {
      const actualWeight = weights.get(String(item.categoryId));
      if (actualWeight === undefined) throw new ApiError(400, `Actual weight is missing for ${item.name}`);
      weights.delete(String(item.categoryId));
      const minor = feeInMinorUnits(actualWeight, item.unitPrice); // saved price, never the current one
      totalMinor += minor;
      return { ...item, actualWeight, finalFee: toMajor(minor), processingStatus: "PENDING" as const };
    });
    if (weights.size > 0) throw new ApiError(400, "Weights include a category that is not in this request");
    if (items.every((i) => i.actualWeight === 0)) throw new ApiError(400, "At least one actual weight must be above zero");

    // COLLECTED and AWAITING_PAYMENT happen atomically; both are kept in the timeline.
    assertTransition("COLLECTED", "AWAITING_PAYMENT");
    const updated = await apply(session, current, {
      $set: {
        items,
        status: "AWAITING_PAYMENT",
        paymentStatus: "UNPAID",
        finalFee: toMajor(totalMinor),
        collectionDate: input.collectedAt ?? new Date(),
        collectionNotes: input.notes,
        proofImage: input.proofImageUrl,
      },
      $push: history(operator._id, "COLLECTED", "AWAITING_PAYMENT"),
    });
    const about = { requestId: current._id };
    await notify(session, [current.customerId], {
      ...about, type: "WASTE_COLLECTED", title: "Waste collected",
      message: `Your waste for ${current.requestNumber} was collected (${sumKg(items.map((i) => i.actualWeight))} kg).`,
    });
    await notify(session, [current.customerId], {
      ...about, type: "FINAL_FEE_READY", title: "Final fee available",
      message: `The final fee for ${current.requestNumber} is ${toMajor(totalMinor).toFixed(2)}.`,
    });
    return updated;
  });
}

function assertPaid(request: Loaded) {
  if (request.status !== "PAID" || request.paymentStatus !== "PAID") {
    throw new ApiError(409, "This is only allowed for a paid request");
  }
}

export function saveRecycling(id: string, operator: AuthUser, input: RecyclingInput) {
  return inTransaction(async (session) => {
    const current = await load(session, id, { operatorId: operator._id });
    assertPaid(current);
    const items = current.items.map((item) => ({ ...item }));

    for (const record of input.records) {
      const item = items.find((i) => String(i.categoryId) === record.categoryId.toLowerCase());
      if (!item || item.actualWeight == null) throw new ApiError(400, "Category is not part of this request");
      const actual = toGrams(item.actualWeight);
      if (record.actualCollectedWeight !== undefined && toGrams(record.actualCollectedWeight) !== actual) {
        throw new ApiError(400, `Collected weight for ${item.name} does not match the collection record`);
      }
      if (toGrams(record.recyclableWeight) + toGrams(record.nonRecyclableWeight) !== actual) {
        throw new ApiError(400, `${item.name}: recyclable + non-recyclable must equal ${item.actualWeight} kg`);
      }
      let centerId = null;
      if (record.recyclingCenterId) {
        const center = await RecyclingCenter.findOne({ _id: record.recyclingCenterId, isActive: true }).session(session).lean();
        if (!center) throw new ApiError(400, "Select an active recycling center");
        const supported = center.supportedCategoryIds.map(String);
        if (supported.length > 0 && !supported.includes(String(item.categoryId))) {
          throw new ApiError(400, `That center does not accept ${item.name}`);
        }
        centerId = center._id;
      }
      Object.assign(item, {
        recyclableWeight: record.recyclableWeight,
        nonRecyclableWeight: record.nonRecyclableWeight,
        processingNotes: record.processingNotes,
        centerId,
        processingStatus: "PROCESSED",
        processedBy: operator._id,
        processedAt: new Date(),
      });
    }
    // A conditional write on the request also conflicts with a concurrent "complete".
    return apply(session, current, { $set: { items } });
  });
}

export function completeRequest(id: string, operator: AuthUser) {
  return inTransaction(async (session) => {
    const current = await load(session, id, { operatorId: operator._id });
    assertPaid(current);
    assertTransition(current.status, "COMPLETED");

    for (const item of current.items) {
      if (item.processingStatus !== "PROCESSED"
        || toGrams(item.recyclableWeight ?? 0) + toGrams(item.nonRecyclableWeight ?? 0) !== toGrams(item.actualWeight ?? 0)) {
        throw new ApiError(409, `${item.name} has not been fully processed`);
      }
    }
    const updated = await apply(session, current, {
      $set: { status: "COMPLETED", completedAt: new Date() }, $push: history(operator._id, "COMPLETED"),
    });
    await notify(session, [current.customerId, ...(await adminIds())], {
      type: "RECYCLING_COMPLETED", title: "Recycling completed",
      message: `Request ${current.requestNumber} has been processed and completed.`, requestId: current._id,
    });
    return updated;
  });
}
