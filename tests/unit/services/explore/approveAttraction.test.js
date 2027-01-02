import test from "node:test";
import assert from "node:assert/strict";
import ExploreAttraction from "../../../../models/ExploreAttraction.js";
import { createAttractionApprover } from "../../../../services/explore/approveAttraction.js";

const cityId = "0123456789abcdef01234567";
const attractionId = "123456789abcdef012345678";
const reviewedAt = new Date("2027-01-01T10:00:00Z");
const base = {
  attractionId, cityId, reviewerId: "editor-123", reviewedAt,
  cityConfirmed: true, contentConfirmed: true, placeholderConfirmed: true,
};
const approver = createAttractionApprover({
  cities: { findOne: async () => ({ _id: cityId }) },
  attractions: { findOne: async () => null },
  now: () => new Date("2027-01-02").getTime(),
});

test("approval requires dated city and content review and an explicit image decision", async () => {
  for (const [input, code] of [
    [{ ...base, cityId: "bad" }, "INVALID_ID"],
    [{ ...base, cityConfirmed: false }, "REVIEW_REQUIRED"],
    [{ ...base, contentConfirmed: false }, "REVIEW_REQUIRED"],
    [{ ...base, reviewerId: "bad id" }, "REVIEW_REQUIRED"],
    [{ ...base, reviewedAt: new Date("2027-01-03") }, "REVIEW_REQUIRED"],
    [{ ...base, placeholderConfirmed: false }, "IMAGE_REVIEW_REQUIRED"],
    [{ ...base, image: {} }, "IMAGE_REVIEW_REQUIRED"],
  ]) await assert.rejects(approver.approve(input), (error) => error.code === code);
});

test("unsupported or unconfirmed Commons metadata cannot be approved", async () => {
  const image = { fileUrl: "https://commons.wikimedia.org/wiki/Special:FilePath/City_Museum.jpg", metadata: {},
    rightsConfirmed: true, author: "Photographer", credit: "Photographer / CC BY" };
  await assert.rejects(approver.approve({ ...base, placeholderConfirmed: false, image }),
    (error) => error.code === "IMAGE_REVIEW_REQUIRED");
});

test("active model records require a consistent publication review", async () => {
  const record = new ExploreAttraction({
    cityId, categoryKey: "museums", title: "Museum", description: "City museum",
    location: { type: "Point", coordinates: [-6.26, 53.35] },
    source: { provider: "wikidata", externalId: "Q123", fetchedAt: reviewedAt }, status: "active",
  });
  await assert.rejects(record.validate(), (error) => Boolean(error.errors.publicationReview));
  record.publicationReview = { reviewerId: "editor-123", reviewedAt,
    cityConfirmed: true, contentConfirmed: true, imageDisposition: "placeholder" };
  await record.validate();
  record.publicationReview.imageDisposition = "reviewed";
  await assert.rejects(record.validate(), (error) => Boolean(error.errors.publicationReview));
});
