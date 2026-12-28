import mongoose from "mongoose";

const citySchema = new mongoose.Schema({
  key: {
    type: String, required: true, trim: true, lowercase: true,
    match: /^[a-z]{2}-[a-z0-9-]+$/, maxlength: 100,
    validate: {
      validator(value) { return value?.startsWith(`${this.countryCode?.toLowerCase()}-`); },
      message: "City key must begin with its country code.",
    },
  },
  name: { type: String, required: true, trim: true, maxlength: 150 },
  region: { type: String, required: true, trim: true, maxlength: 150 },
  countryCode: { type: String, required: true, trim: true, uppercase: true, match: /^[A-Z]{2}$/ },
  status: { type: String, required: true, enum: ["active", "unavailable"], default: "unavailable" },
}, { collection: "explore_cities", timestamps: true });

citySchema.index({ key: 1 }, { unique: true });
citySchema.index({ status: 1, name: 1 });

export default mongoose.model("explore_city", citySchema);
