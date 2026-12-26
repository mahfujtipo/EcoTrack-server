/**
 * Turns stored requests into the flat shape the frontend reads (PickupRequest in
 * features/customer/shared.tsx). The database structure stays nested.
 */
import type { Types } from "mongoose";
import type { CollectionRequestData } from "../../models/collection-request.model.js";
import { findUserById } from "../users/user.service.js";

export type StoredRequest = CollectionRequestData & { _id: Types.ObjectId };

export async function presentRequests(docs: StoredRequest[]) {
  const operatorIds = [...new Set(docs.flatMap((d) => (d.operatorId ? [d.operatorId] : [])))];
  const operators = await Promise.all(operatorIds.map(findUserById));
  const operatorFor = new Map(operators.flatMap((o) => (o ? [[o._id, o] as const] : [])));

  return docs.map((d) => {
    const operator = d.operatorId ? operatorFor.get(d.operatorId) : undefined;
    return {
      _id: d._id,
      requestNumber: d.requestNumber,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      status: d.status,
      paymentStatus: d.paymentStatus,
      customerId: d.customerId,
      customer: d.customerSnapshot,
      operatorId: d.operatorId,
      operator: operator && { _id: operator._id, name: operator.name, phone: operator.phone, image: operator.image },
      items: d.items.map((item) => ({ ...item, processedBy: undefined })),
      address: d.address,
      areaId: d.areaId,
      areaName: d.areaName,
      city: d.city,
      preferredDate: d.preferredDate,
      timeSlot: d.timeSlot,
      instructions: d.instructions,
      scheduledDate: d.scheduledDate,
      scheduledSlot: d.scheduledSlot,
      estimatedFee: d.estimatedFee,
      finalFee: d.finalFee,
      collectionDate: d.collectionDate,
      collectionNotes: d.collectionNotes,
      proofImage: d.proofImage,
      rejectionReason: d.rejectionReason,
      cancellationReason: d.cancellationReason,
      approvedAt: d.approvedAt,
      completedAt: d.completedAt,
    };
  });
}

export const presentRequest = async (doc: StoredRequest) => (await presentRequests([doc]))[0]!;

/** Per-category recycling view of a request, taken from its items. */
export const recyclingRecords = (d: StoredRequest) =>
  d.items.filter((i) => i.processingStatus).map((i) => ({
    requestId: d._id,
    categoryId: i.categoryId,
    categoryName: i.name,
    actualCollectedWeight: i.actualWeight,
    recyclableWeight: i.recyclableWeight,
    nonRecyclableWeight: i.nonRecyclableWeight,
    recyclingCenterId: i.centerId,
    processingNotes: i.processingNotes,
    processingStatus: i.processingStatus,
  }));
