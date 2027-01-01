import ExploreCity from "../../models/ExploreCity.js";
import ExploreAttraction from "../../models/ExploreAttraction.js";
import { isCanonicalExploreId } from "../../utils/localExploreContract.js";

export class AttractionDraftError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Persist a city-linked candidate as an unpublished draft. Never refresh an existing record here. */
export const createAttractionDraftWriter = ({ cities = ExploreCity, attractions = ExploreAttraction, now = Date.now } = {}) => ({
  async upsert(candidate) {
    if (!isCanonicalExploreId(candidate?.cityId)) {
      throw new AttractionDraftError("INVALID_CITY_ID", "Choose a canonical city ID.");
    }
    const city = await cities.findOne({ _id: candidate.cityId, status: "active" });
    if (!city) throw new AttractionDraftError("CITY_UNAVAILABLE", "The selected city is unavailable.");

    // Whitelist candidate fields: callers cannot set status, image, or review metadata.
    const draft = new ExploreAttraction({
      cityId: candidate.cityId,
      categoryKey: candidate.categoryKey,
      title: candidate.title,
      description: candidate.description,
      location: candidate.location,
      source: candidate.source,
      status: "draft",
    });
    await draft.validate();
    const timestamp = new Date(now());
    const insert = { ...draft.toObject(), createdAt: timestamp, updatedAt: timestamp };
    const filter = {
      "source.provider": draft.source.provider,
      "source.externalId": draft.source.externalId,
    };
    let record;
    try {
      record = await attractions.findOneAndUpdate(filter, { $setOnInsert: insert }, {
        upsert: true, returnDocument: "after", runValidators: true,
        setDefaultsOnInsert: false, timestamps: false,
      });
    } catch (error) {
      // The provider-identity unique index resolves concurrent insert races.
      if (error.code !== 11000 || !error.keyPattern?.["source.provider"] ||
          !error.keyPattern?.["source.externalId"]) throw error;
      record = await attractions.findOne(filter);
      if (!record) throw error;
    }
    if (String(record.cityId) !== candidate.cityId) {
      throw new AttractionDraftError("CITY_CONFLICT", "This source place belongs to another city.");
    }
    if (record.status === "removed") {
      throw new AttractionDraftError("ATTRACTION_REMOVED", "This attraction has been removed.");
    }
    return record;
  },
});
