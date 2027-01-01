import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import ExploreCity from "../../models/ExploreCity.js";
import ExploreAttraction from "../../models/ExploreAttraction.js";
import { createAttractionDraftWriter } from "../../services/explore/upsertAttractionDraft.js";

const enabled = process.env.RUN_MONGODB_INTEGRATION === "1";

test("concurrent draft upserts keep one stable attraction and never republish a removed record", { skip: !enabled, timeout: 30000 }, async () => {
  const mongo = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
  try {
    await mongoose.connect(mongo.getUri("clickmate_explore_draft_test"));
    await Promise.all([ExploreCity.init(), ExploreAttraction.init()]);
    const city = await ExploreCity.create({ key: "ie-dublin", name: "Dublin", region: "Leinster", countryCode: "IE", status: "active" });
    const input = {
      cityId: String(city._id), categoryKey: "museums", title: "City Museum",
      description: "Museum in the city", location: { type: "Point", coordinates: [-6.26, 53.35] },
      source: { provider: "wikidata", externalId: "Q123", fetchedAt: new Date("2027-01-01") },
    };
    const writer = createAttractionDraftWriter();
    const records = await Promise.all([writer.upsert(input), writer.upsert(input), writer.upsert(input)]);
    assert.equal(new Set(records.map((record) => String(record._id))).size, 1);
    assert.equal(await ExploreAttraction.countDocuments({}), 1);
    assert.equal(records[0].status, "draft");
    const originalUpdate = records[0].updatedAt.getTime();
    const repeated = await writer.upsert({ ...input, title: "Changed title", status: "active" });
    assert.equal(String(repeated._id), String(records[0]._id));
    assert.equal(repeated.title, "City Museum");
    assert.equal(repeated.updatedAt.getTime(), originalUpdate);
    await ExploreAttraction.updateOne({ _id: records[0]._id }, { status: "removed" });
    await assert.rejects(writer.upsert(input), (error) => error.code === "ATTRACTION_REMOVED");
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});
