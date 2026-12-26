import { Schema, model, type InferSchemaType } from "mongoose";
import { PAYMENT_STATUSES, REQUEST_STATUSES } from "../types/index.js";

const amount = { type: Number, min: 0 };

// name and unitPrice are snapshots: later category edits never touch them.
const itemSchema = new Schema(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: "WasteCategory", required: true },
    name: { type: String, required: true },
    unitPrice: { ...amount, required: true },
    estimatedWeight: { ...amount, required: true },
    actualWeight: amount,
    estimatedFee: { ...amount, required: true },
    finalFee: amount,
    description: String,
    image: String,
    recyclableWeight: amount,
    nonRecyclableWeight: amount,
    centerId: { type: Schema.Types.ObjectId, ref: "RecyclingCenter" },
    processingNotes: String,
    processingStatus: { type: String, enum: ["PENDING", "PROCESSED"] },
    processedAt: Date,
    processedBy: String,
  },
  { _id: false },
);

const schema = new Schema(
  {
    requestNumber: { type: String, required: true, unique: true },
    customerId: { type: String, required: true },
    customerSnapshot: { name: String, email: String, phone: String },
    operatorId: String,
    status: { type: String, enum: REQUEST_STATUSES, default: "REQUESTED" },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: "UNPAID" },
    timeline: [{ _id: false, status: { type: String, enum: REQUEST_STATUSES }, at: Date, by: String }],
    items: { type: [itemSchema], required: true },
    areaId: { type: Schema.Types.ObjectId, ref: "ServiceArea", required: true },
    areaName: { type: String, required: true },
    city: String,
    address: { type: String, required: true },
    preferredDate: { type: Date, required: true },
    timeSlot: { type: String, required: true },
    instructions: String,
    scheduledDate: Date,
    scheduledSlot: String,
    collectionDate: Date,
    collectionNotes: String,
    proofImage: String,
    estimatedFee: { ...amount, required: true },
    finalFee: amount,
    rejectionReason: String,
    cancellationReason: String,
    approvedAt: Date,
    completedAt: Date,
  },
  { timestamps: true, collection: "requests" },
);
schema.index({ customerId: 1, createdAt: -1 });
schema.index({ operatorId: 1, status: 1, createdAt: -1 });
schema.index({ status: 1, createdAt: -1 });
schema.index({ paymentStatus: 1, createdAt: -1 });
schema.index({ areaId: 1, createdAt: -1 });
schema.index({ "items.categoryId": 1 });
schema.index({ "items.processingStatus": 1, "items.processedAt": 1 });
schema.index({ createdAt: -1 }); // unfiltered admin list and date-range statistics
schema.index({ collectionDate: 1 });
schema.index({ operatorId: 1, preferredDate: 1 });

export type CollectionRequestData = InferSchemaType<typeof schema>;
export const CollectionRequest = model("CollectionRequest", schema);
