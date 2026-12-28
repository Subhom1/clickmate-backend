import test from "node:test";
import assert from "node:assert/strict";
import ExploreCity from "../../../models/ExploreCity.js";
import ExploreAttraction from "../../../models/ExploreAttraction.js";

const cityId = "0123456789abcdef01234567";
const attraction = (overrides = {}) => new ExploreAttraction({
  cityId,
  categoryKey: " museums ",
  title: " City Museum ",
  description: " A local museum ",
  location: { type: "Point", coordinates: [-6.26, 53.35] },
  source: { provider: "wikidata", externalId: "Q123", url: "https://www.wikidata.org/wiki/Q123", fetchedAt: new Date() },
  ...overrides,
});

test("city has a stable canonical key and starts unavailable", async () => {
  const city = new ExploreCity({ key: " IE-DUBLIN ", name: " Dublin ", region: " Leinster ", countryCode: " ie " });
  await city.validate();
  assert.equal(city.key, "ie-dublin");
  assert.equal(city.name, "Dublin");
  assert.equal(city.countryCode, "IE");
  assert.equal(city.status, "unavailable");
  assert.ok(ExploreCity.schema.indexes().some(([fields, options]) => fields.key === 1 && options.unique));
  await assert.rejects(new ExploreCity({ key: "dublin", name: "Dublin", region: "Leinster", countryCode: "IE" }).validate());
  await assert.rejects(new ExploreCity({ key: "us-dublin", name: "Dublin", region: "Leinster", countryCode: "IE" }).validate());
});

test("attraction keeps ClickMate identity separate from provider identity", async () => {
  const place = attraction();
  await place.validate();
  assert.equal(place.categoryKey, "museums");
  assert.equal(place.title, "City Museum");
  assert.equal(place.status, "draft");
  assert.equal(place.source.externalId, "Q123");
  assert.notEqual(String(place._id), place.source.externalId);
  assert.ok(ExploreAttraction.schema.indexes().some(([fields, options]) =>
    fields["source.provider"] === 1 && fields["source.externalId"] === 1 && options.unique));
  assert.ok(ExploreAttraction.schema.indexes().some(([fields]) => fields.cityId === 1 && fields.status === 1));
});

test("attraction requires city, provenance, description, and bounded coordinates", async () => {
  const place = attraction({ cityId: undefined, description: " ", location: { type: "Point", coordinates: [200, 95] }, source: undefined });
  await assert.rejects(place.validate(), (error) =>
    Boolean(error.errors.cityId && error.errors.description && error.errors["location.coordinates"] && error.errors.source));
});

test("image is optional, but a provided image requires review and attribution", async () => {
  const withoutImage = attraction();
  await withoutImage.validate();
  assert.equal(withoutImage.image, undefined);

  const unreviewed = attraction({ image: { url: "https://example.com/image.jpg", license: "CC BY" } });
  await assert.rejects(unreviewed.validate(), (error) => Boolean(
    error.errors["image.filePageUrl"] && error.errors["image.author"] &&
    error.errors["image.credit"] && error.errors["image.licenseUrl"] &&
    error.errors["image.reviewedAt"] && error.errors["image.reviewerId"]));

  const reviewed = attraction({ image: {
    url: "https://example.com/image.jpg",
    filePageUrl: "https://commons.wikimedia.org/wiki/File:Example.jpg",
    author: "Photographer", credit: "Photographer / CC BY 4.0",
    license: "CC BY", licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    reviewedAt: new Date(), reviewerId: "editor-1",
  } });
  await reviewed.validate();
  assert.equal(reviewed.image.status, "approved");
});
