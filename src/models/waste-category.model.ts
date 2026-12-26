import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: { type: String, required: true },
    description: { type: String, required: true, trim: true, maxlength: 1000 },
    image: { type: String, required: true },
    examples: { type: [String], default: [] },
    pricePerKg: { type: Number, required: true, min: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "categories" },
);
schema.index({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });
schema.index({ slug: 1 }, { unique: true });
schema.index({ isActive: 1, name: 1 });

export const WasteCategory = model("WasteCategory", schema);
