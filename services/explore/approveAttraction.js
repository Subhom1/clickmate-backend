import ExploreCity from "../../models/ExploreCity.js";
import ExploreAttraction from "../../models/ExploreAttraction.js";
import { isCanonicalExploreId } from "../../utils/localExploreContract.js";
import { screenCommonsImage, approveCommonsImage } from "./commonsImageReview.js";

export class AttractionApprovalError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Trusted editorial workflow only. This service is not exposed as a public route. */
export const createAttractionApprover = ({ cities = ExploreCity, attractions = ExploreAttraction, now = Date.now } = {}) => ({
  async approve(input) {
    if (!isCanonicalExploreId(input?.attractionId) || !isCanonicalExploreId(input?.cityId)) {
      throw new AttractionApprovalError("INVALID_ID", "Choose canonical attraction and city IDs.");
    }
    if (input.cityConfirmed !== true || input.contentConfirmed !== true ||
        !/^[a-zA-Z0-9._-]{3,100}$/.test(input.reviewerId ?? "") ||
        !(input.reviewedAt instanceof Date) || !Number.isFinite(input.reviewedAt.getTime()) ||
        input.reviewedAt.getTime() > now()) {
      throw new AttractionApprovalError("REVIEW_REQUIRED", "Confirm the city and content with a dated editor review.");
    }
    const hasImage = input.image !== undefined;
    if (hasImage === (input.placeholderConfirmed === true)) {
      throw new AttractionApprovalError("IMAGE_REVIEW_REQUIRED", "Approve an image or confirm the placeholder.");
    }
    let image;
    if (hasImage) {
      const screened = screenCommonsImage(input.image?.fileUrl, input.image?.metadata);
      image = approveCommonsImage(screened, {
        rightsConfirmed: input.image?.rightsConfirmed,
        author: input.image?.author, credit: input.image?.credit,
        reviewerId: input.reviewerId, reviewedAt: input.reviewedAt,
      });
      if (!image) throw new AttractionApprovalError("IMAGE_REVIEW_REQUIRED", "Review the Commons file and its usage rights.");
    }
    const city = await cities.findOne({ _id: input.cityId, status: "active" });
    if (!city) throw new AttractionApprovalError("CITY_UNAVAILABLE", "The selected city is unavailable.");
    const record = await attractions.findOne({ _id: input.attractionId, cityId: input.cityId, status: "draft" });
    if (!record) throw new AttractionApprovalError("ATTRACTION_UNAVAILABLE", "The draft is unavailable or belongs to another city.");

    const publicationReview = {
      reviewerId: input.reviewerId, reviewedAt: input.reviewedAt,
      cityConfirmed: true, contentConfirmed: true,
      imageDisposition: image ? "reviewed" : "placeholder",
    };
    // Validate the complete candidate. Update validators alone only check modified paths.
    const candidate = new ExploreAttraction({ ...record.toObject(), status: "active", image, publicationReview });
    await candidate.validate();
    const update = { $set: { status: "active", publicationReview } };
    if (image) update.$set.image = image;
    else update.$unset = { image: 1 };
    const approved = await attractions.findOneAndUpdate({
      _id: record._id, cityId: record.cityId, status: "draft", updatedAt: record.updatedAt,
    }, update, { returnDocument: "after", runValidators: true });
    if (!approved) throw new AttractionApprovalError("ATTRACTION_CHANGED", "The draft changed during review. Review it again.");
    return approved;
  },
});
