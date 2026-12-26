import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    userId: { type: String, required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    requestId: { type: Schema.Types.ObjectId, ref: "CollectionRequest" },
    type: { type: String, required: true },
    isRead: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ userId: 1, isRead: 1, createdAt: -1 });

export const Notification = model("Notification", schema);
