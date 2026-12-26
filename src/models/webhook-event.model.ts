import { Schema, model } from "mongoose";

/** Processed gateway events: the unique id makes redelivery harmless. */
const schema = new Schema(
  { eventId: { type: String, required: true, unique: true }, type: { type: String, required: true } },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const WebhookEvent = model("WebhookEvent", schema);
