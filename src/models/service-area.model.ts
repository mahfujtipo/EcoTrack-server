import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    city: { type: String, required: true, trim: true },
    district: { type: String, trim: true, default: "" }, // the form has one "City or district" field
    description: { type: String, trim: true, default: "", maxlength: 500 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "areas" },
);
schema.index({ name: 1, city: 1, district: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });
schema.index({ isActive: 1, name: 1 });

export const ServiceArea = model("ServiceArea", schema);
