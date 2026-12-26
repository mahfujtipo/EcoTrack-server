import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    address: { type: String, required: true, trim: true },
    city: { type: String, trim: true, default: "" },
    areaId: { type: Schema.Types.ObjectId, ref: "ServiceArea" },
    contact: { type: String, trim: true, default: "" },
    supportedCategoryIds: { type: [{ type: Schema.Types.ObjectId, ref: "WasteCategory" }], default: [] },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "recyclingCenters" },
);
schema.index({ name: 1 }, { unique: true });
schema.index({ isActive: 1, name: 1 });

export const RecyclingCenter = model("RecyclingCenter", schema);
