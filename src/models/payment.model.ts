import { Schema, model } from "mongoose";
import { PAYMENT_STATUSES } from "../types/index.js";

const schema = new Schema(
  {
    requestId: { type: Schema.Types.ObjectId, ref: "CollectionRequest", required: true },
    customerId: { type: String, required: true },
    requestNumber: String,
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, lowercase: true },
    provider: { type: String, enum: ["stripe"], required: true },
    transactionId: String,
    gatewayReference: String, // Stripe Checkout Session id
    status: { type: String, enum: PAYMENT_STATUSES, default: "PENDING" },
    gatewayResponse: Schema.Types.Mixed,
    method: { type: String, default: "card" },
    failureReason: String,
    checkoutUrl: String,
    paidAt: Date,
  },
  { timestamps: true },
);
const whenString = { $type: "string" } as const;
schema.index({ transactionId: 1 }, { unique: true, partialFilterExpression: { transactionId: whenString } });
schema.index({ gatewayReference: 1 }, { unique: true, partialFilterExpression: { gatewayReference: whenString } });
// The database itself refuses a second successful payment for one request.
schema.index({ requestId: 1 }, { unique: true, name: "one_paid_payment_per_request", partialFilterExpression: { status: "PAID" } });
// Only one checkout can be open per request, even with simultaneous clicks.
schema.index({ requestId: 1 }, { unique: true, name: "one_pending_payment_per_request", partialFilterExpression: { status: "PENDING" } });
schema.index({ requestId: 1, createdAt: -1 }, { name: "request_history" });
schema.index({ customerId: 1, createdAt: -1 });
schema.index({ status: 1, paidAt: -1 });

export const Payment = model("Payment", schema);
