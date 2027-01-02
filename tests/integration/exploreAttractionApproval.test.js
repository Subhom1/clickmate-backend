import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import ExploreCity from "../../models/ExploreCity.js";
import ExploreAttraction from "../../models/ExploreAttraction.js";
import { createAttractionApprover } from "../../services/explore/approveAttraction.js";

const enabled = process.env.RUN_MONGODB_INTEGRATION === "1";
const reviewedAt = new Date("2027-01-01T10:00:00Z");
const fileUrl = "https://commons.wikimedia.org/wiki/Special:FilePath/City_Museum.jpg";
const metadata = { query: { pages: [{ title: "File:City Museum.jpg", imageinfo: [{
  mime: "image/jpeg", url: "https://upload.wikimedia.org/wikipedia/commons/1/12/City_Museum.jpg",
  descriptionurl: "https://commons.wikimedia.org/wiki/File:City_Museum.jpg",
  extmetadata: { LicenseShortName: { value: "CC BY 4.0" },
    LicenseUrl: { value: "https://creativecommons.org/licenses/by/4.0" },
    Artist: { value: "Photographer" }, Credit: { value: "Photographer / Commons" } },
}] }] } };

test("only a reviewed draft in an active city is published, and concurrent or removed drafts stay blocked", { skip: !enabled, timeout: 30000 }, async () => {
  const mongo = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
  try {
    await mongoose.connect(mongo.getUri("clickmate_explore_approval_test"));
    const city = await ExploreCity.create({ key: "ie-dublin", name: "Dublin", region: "Leinster", countryCode: "IE", status: "active" });
    const other = await ExploreCity.create({ key: "ie-cork", name: "Cork", region: "Munster", countryCode: "IE", status: "active" });
    const draft = (externalId) => ExploreAttraction.create({ cityId: city._id, categoryKey: "museums",
      title: "City Museum", description: "Museum in Dublin", location: { type: "Point", coordinates: [-6.26, 53.35] },
      source: { provider: "wikidata", externalId, fetchedAt: reviewedAt } });
    const place = await draft("Q123");
    const approver = createAttractionApprover();
    const input = { attractionId: String(place._id), cityId: String(city._id), reviewerId: "editor-123",
      reviewedAt, cityConfirmed: true, contentConfirmed: true, placeholderConfirmed: true };
    await assert.rejects(approver.approve({ ...input, cityId: String(other._id) }),
      (error) => error.code === "ATTRACTION_UNAVAILABLE");
    await ExploreCity.updateOne({ _id: city._id }, { status: "unavailable" });
    await assert.rejects(approver.approve(input), (error) => error.code === "CITY_UNAVAILABLE");
    await ExploreCity.updateOne({ _id: city._id }, { status: "active" });

    const results = await Promise.allSettled([approver.approve(input), approver.approve(input)]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
    const published = await ExploreAttraction.findById(place._id);
    assert.equal(published.status, "active");
    assert.equal(published.publicationReview.imageDisposition, "placeholder");
    assert.equal(published.image, undefined);

    const removed = await draft("Q456");
    await ExploreAttraction.updateOne({ _id: removed._id }, { status: "removed" });
    await assert.rejects(approver.approve({ ...input, attractionId: String(removed._id) }),
      (error) => error.code === "ATTRACTION_UNAVAILABLE");

    const pictured = await draft("Q789");
    await assert.rejects(approver.approve({ ...input, attractionId: String(pictured._id),
      placeholderConfirmed: false,
      image: { fileUrl, metadata, rightsConfirmed: false, author: "Photographer", credit: "Photographer / CC BY 4.0" } }),
    (error) => error.code === "IMAGE_REVIEW_REQUIRED");
    assert.equal((await ExploreAttraction.findById(pictured._id)).status, "draft");
    const withImage = await approver.approve({ ...input, attractionId: String(pictured._id),
      placeholderConfirmed: false,
      image: { fileUrl, metadata, rightsConfirmed: true, author: "Photographer", credit: "Photographer / CC BY 4.0" } });
    assert.equal(withImage.status, "active");
    assert.equal(withImage.publicationReview.imageDisposition, "reviewed");
    assert.equal(withImage.image.license, "CC BY");
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});
