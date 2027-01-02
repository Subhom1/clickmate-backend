import mongoose from "mongoose";

const sourceSchema = new mongoose.Schema({
  provider: { type: String, required: true, enum: ["wikidata", "manual"] },
  externalId: { type: String, required: true, trim: true, maxlength: 200 },
  url: { type: String, trim: true, match: /^https:\/\//, maxlength: 2000 },
  fetchedAt: { type: Date, required: true },
  updatedAt: Date,
}, { _id: false });

const imageSchema = new mongoose.Schema({
  url: { type: String, required: true, trim: true, match: /^https:\/\//, maxlength: 2000 },
  filePageUrl: { type: String, required: true, trim: true, match: /^https:\/\//, maxlength: 2000 },
  author: { type: String, required: true, trim: true, maxlength: 500 },
  credit: { type: String, required: true, trim: true, maxlength: 1000 },
  license: { type: String, required: true, enum: ["CC0", "Public Domain", "CC BY"] },
  licenseUrl: { type: String, required: true, trim: true, match: /^https:\/\//, maxlength: 2000 },
  reviewedAt: { type: Date, required: true },
  reviewerId: { type: String, required: true, trim: true, maxlength: 200 },
  status: { type: String, required: true, enum: ["approved", "removed"], default: "approved" },
}, { _id: false });

const publicationReviewSchema = new mongoose.Schema({
  reviewerId: { type: String, required: true, trim: true, match: /^[a-zA-Z0-9._-]{3,100}$/ },
  reviewedAt: { type: Date, required: true },
  cityConfirmed: { type: Boolean, required: true, enum: [true] },
  contentConfirmed: { type: Boolean, required: true, enum: [true] },
  imageDisposition: { type: String, required: true, enum: ["reviewed", "placeholder"] },
}, { _id: false });

const attractionSchema = new mongoose.Schema({
  cityId: { type: mongoose.Schema.Types.ObjectId, ref: "explore_city", required: true },
  categoryKey: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9-]+$/, maxlength: 100 },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, required: true, trim: true, maxlength: 1000 },
  location: {
    type: { type: String, required: true, enum: ["Point"], default: "Point" },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (value) => Array.isArray(value) && value.length === 2 &&
          value[0] >= -180 && value[0] <= 180 && value[1] >= -90 && value[1] <= 90,
        message: "Coordinates must be [longitude, latitude] within valid bounds.",
      },
    },
  },
  source: { type: sourceSchema, required: true },
  image: imageSchema,
  publicationReview: publicationReviewSchema,
  status: { type: String, required: true, enum: ["draft", "active", "paused", "removed"], default: "draft" },
}, { collection: "explore_attractions", timestamps: true });

attractionSchema.pre("validate", function requirePublicationReview() {
  if (this.status !== "active") return;
  if (!this.publicationReview?.cityConfirmed || !this.publicationReview?.contentConfirmed ||
      !this.publicationReview?.reviewerId || !this.publicationReview?.reviewedAt ||
      (this.publicationReview.imageDisposition === "reviewed" && this.image?.status !== "approved") ||
      (this.publicationReview.imageDisposition === "reviewed" &&
        (this.image?.reviewerId !== this.publicationReview.reviewerId ||
          this.image?.reviewedAt?.getTime() !== this.publicationReview.reviewedAt.getTime())) ||
      (this.publicationReview.imageDisposition === "placeholder" && this.image) ||
      !["reviewed", "placeholder"].includes(this.publicationReview.imageDisposition)) {
    this.invalidate("publicationReview", "Active attractions require city, content, and image or placeholder review.");
  }
});

attractionSchema.index({ "source.provider": 1, "source.externalId": 1 }, { unique: true });
attractionSchema.index({ cityId: 1, status: 1, _id: 1 });

export default mongoose.model("explore_attraction", attractionSchema);
