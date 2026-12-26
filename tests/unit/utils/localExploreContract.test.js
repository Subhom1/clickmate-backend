import test from "node:test";
import assert from "node:assert/strict";
import {
  isCanonicalExploreId,
  validateLocalExploreSelection,
  localExploreScopesCompatible,
} from "../../../utils/localExploreContract.js";

const cityId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const otherCityId = "bbbbbbbbbbbbbbbbbbbbbbbb";
const attractionId = "cccccccccccccccccccccccc";
const otherAttractionId = "dddddddddddddddddddddddd";
const city = { _id: cityId, status: "active" };
const attraction = { _id: attractionId, cityId, categoryKey: "hikes", status: "active" };

test("local IDs use canonical ClickMate ObjectId strings", () => {
  assert.equal(isCanonicalExploreId(cityId), true);
  for (const id of [cityId.toUpperCase(), `${cityId}0`, "nearby", 123, null]) {
    assert.equal(isCanonicalExploreId(id), false);
  }
});

test("city-wide and attraction selection require active canonical records", () => {
  assert.deepEqual(validateLocalExploreSelection({ searchScope: "city", cityId, query: "hikes" }, { city }), {
    searchScope: "city", cityId, attractionId: null,
  });
  assert.deepEqual(validateLocalExploreSelection({ searchScope: "attraction", cityId, attractionId, query: "hikes" }, { city, attraction }), {
    searchScope: "attraction", cityId, attractionId,
  });
  assert.throws(() => validateLocalExploreSelection({ searchScope: "city", cityId: "nearby", query: "hikes" }, { city }), { code: "INVALID_CITY_ID" });
  assert.throws(() => validateLocalExploreSelection({ searchScope: "attraction", cityId, attractionId: "nearby", query: "hikes" }, { city, attraction }), { code: "INVALID_ATTRACTION_ID" });
  assert.throws(() => validateLocalExploreSelection({ searchScope: "city", cityId, attractionId, query: "hikes" }, { city }), { code: "INVALID_SCOPE" });
  assert.throws(() => validateLocalExploreSelection({ cityId, query: "hikes" }, { city }), { code: "INVALID_SCOPE" });
});

test("an attraction must be available in the selected active city", () => {
  const selected = { searchScope: "attraction", cityId, attractionId, query: "hikes" };
  assert.throws(() => validateLocalExploreSelection(selected, { city: { ...city, status: "paused" }, attraction }), { code: "CITY_UNAVAILABLE" });
  assert.throws(() => validateLocalExploreSelection(selected, { city, attraction: { ...attraction, cityId: otherCityId } }), { code: "ATTRACTION_UNAVAILABLE" });
  assert.throws(() => validateLocalExploreSelection(selected, { city, attraction: { ...attraction, status: "removed" } }), { code: "ATTRACTION_UNAVAILABLE" });
  assert.throws(() => validateLocalExploreSelection({ ...selected, query: "movies" }, { city, attraction }), { code: "ATTRACTION_UNAVAILABLE" });
  assert.throws(() => validateLocalExploreSelection(selected, { city, attraction: null }), { code: "ATTRACTION_UNAVAILABLE" });
});

test("local match scope respects city and selected attraction", () => {
  const chosen = { searchScope: "attraction", cityId, attractionId };
  const same = { ...chosen };
  const differentPlace = { ...chosen, attractionId: otherAttractionId };
  const openCity = { searchScope: "city", cityId, attractionId: null };
  const elsewhere = { searchScope: "city", cityId: otherCityId };
  assert.equal(localExploreScopesCompatible(chosen, same), true);
  assert.equal(localExploreScopesCompatible(chosen, differentPlace), false);
  assert.equal(localExploreScopesCompatible(openCity, chosen), true);
  assert.equal(localExploreScopesCompatible(chosen, openCity), true);
  assert.equal(localExploreScopesCompatible(openCity, { ...openCity }), true);
  assert.equal(localExploreScopesCompatible(chosen, elsewhere), false);
  assert.equal(localExploreScopesCompatible(openCity, elsewhere), false);
});

test("legacy keyword records stay separate during a mixed-version rollout", () => {
  const oldRecord = { query: "hikes" };
  const newLegacyRecord = { query: "hikes", searchScope: null, cityId: null, attractionId: null };
  const localRecord = { query: "hikes", searchScope: "city", cityId };
  assert.equal(localExploreScopesCompatible(oldRecord, newLegacyRecord), true);
  assert.equal(localExploreScopesCompatible(oldRecord, localRecord), false);
  assert.equal(localExploreScopesCompatible(localRecord, oldRecord), false);
  assert.equal(localExploreScopesCompatible({ query: "hikes", cityId }, oldRecord), false);
  assert.equal(localExploreScopesCompatible({ query: "hikes", searchScope: "legacy" }, oldRecord), false);
  assert.equal(localExploreScopesCompatible({ searchScope: "city", cityId, attractionId }, localRecord), false);
});
