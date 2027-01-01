import test from "node:test";
import assert from "node:assert/strict";
import ExploreAttraction from "../../../../models/ExploreAttraction.js";
import { createAttractionDraftWriter } from "../../../../services/explore/upsertAttractionDraft.js";

const cityId = "0123456789abcdef01234567";
const otherCityId = "abcdef0123456789abcdef01";
const candidate = (overrides = {}) => ({
  cityId, categoryKey: "museums", title: "City Museum", description: "Museum in the city",
  location: { type: "Point", coordinates: [-6.26, 53.35] },
  source: { provider: "wikidata", externalId: "Q123", fetchedAt: new Date("2027-01-01") },
  ...overrides,
});

const fakeStore = () => {
  const records = new Map();
  const calls = [];
  return {
    records, calls,
    async findOneAndUpdate(filter, update, options) {
      calls.push({ filter, update, options });
      const key = `${filter["source.provider"]}:${filter["source.externalId"]}`;
      if (!records.has(key)) records.set(key, new ExploreAttraction(update.$setOnInsert));
      return records.get(key);
    },
    async findOne(filter) { return records.get(`${filter["source.provider"]}:${filter["source.externalId"]}`); },
  };
};

test("upserts one unpublished draft by provider identity and preserves its ID", async () => {
  const attractions = fakeStore();
  const writer = createAttractionDraftWriter({
    cities: { findOne: async () => ({ _id: cityId, status: "active" }) }, attractions,
    now: () => Date.parse("2027-01-01T10:00:00Z"),
  });
  const first = await writer.upsert(candidate({ status: "active", image: { url: "https://unreviewed.example/img" } }));
  const second = await writer.upsert(candidate({ title: "Changed title" }));
  assert.equal(String(first._id), String(second._id));
  assert.equal(second.title, "City Museum");
  assert.equal(second.status, "draft");
  assert.equal(second.image, undefined);
  assert.equal(attractions.records.size, 1);
  assert.deepEqual(attractions.calls[0].filter, { "source.provider": "wikidata", "source.externalId": "Q123" });
  assert.equal(attractions.calls[0].options.upsert, true);
  assert.equal(attractions.calls[0].options.timestamps, false);
});

test("requires an active canonical city and valid draft fields", async () => {
  let writes = 0;
  const writer = createAttractionDraftWriter({
    cities: { findOne: async (filter) => filter._id === cityId ? { _id: cityId } : null },
    attractions: { findOneAndUpdate: async () => { writes += 1; } },
  });
  await assert.rejects(writer.upsert(candidate({ cityId: "invalid" })), (error) => error.code === "INVALID_CITY_ID");
  await assert.rejects(writer.upsert(candidate({ cityId: otherCityId })), (error) => error.code === "CITY_UNAVAILABLE");
  await assert.rejects(writer.upsert(candidate({ title: " " })), (error) => Boolean(error.errors?.title));
  assert.equal(writes, 0);
});

test("does not reassign or reactivate existing provider records", async () => {
  const attractions = fakeStore();
  const writer = createAttractionDraftWriter({ cities: { findOne: async () => ({ _id: cityId }) }, attractions });
  const first = await writer.upsert(candidate());
  first.cityId = otherCityId;
  await assert.rejects(writer.upsert(candidate()), (error) => error.code === "CITY_CONFLICT");
  first.cityId = cityId;
  first.status = "removed";
  await assert.rejects(writer.upsert(candidate()), (error) => error.code === "ATTRACTION_REMOVED");
});

test("recovers a same-provider insert race only when the unique index identifies it", async () => {
  const existing = new ExploreAttraction(candidate());
  const indexError = Object.assign(new Error("duplicate"), {
    code: 11000, keyPattern: { "source.provider": 1, "source.externalId": 1 },
  });
  const writer = createAttractionDraftWriter({
    cities: { findOne: async () => ({ _id: cityId }) },
    attractions: { findOneAndUpdate: async () => { throw indexError; }, findOne: async () => existing },
  });
  assert.equal(await writer.upsert(candidate()), existing);
  const otherError = Object.assign(new Error("other unique index"), { code: 11000, keyPattern: { _id: 1 } });
  const failing = createAttractionDraftWriter({
    cities: { findOne: async () => ({ _id: cityId }) },
    attractions: { findOneAndUpdate: async () => { throw otherError; } },
  });
  await assert.rejects(failing.upsert(candidate()), (error) => error === otherError);
});
