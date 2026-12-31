import test from "node:test";
import assert from "node:assert/strict";
import { commonsFileTitle, commonsMetadataUrl, screenCommonsImage, approveCommonsImage } from "../../../../services/explore/commonsImageReview.js";
import ExploreAttraction from "../../../../models/ExploreAttraction.js";

const sourceUrl = "http://commons.wikimedia.org/wiki/Special:FilePath/City_Museum.jpg";
const payload = (overrides = {}) => ({ query: { pages: [{
  title: "File:City Museum.jpg",
  imageinfo: [{
    mime: "image/jpeg",
    url: "https://upload.wikimedia.org/wikipedia/commons/1/12/City_Museum.jpg",
    descriptionurl: "https://commons.wikimedia.org/wiki/File:City_Museum.jpg",
    extmetadata: {
      LicenseShortName: { value: "CC BY 4.0" },
      LicenseUrl: { value: "https://creativecommons.org/licenses/by/4.0" },
      Artist: { value: "<a href='https://example.com'>Photographer</a>" },
      Credit: { value: "Photographer / Wikimedia Commons" },
    },
    ...overrides,
  }],
}] } });

test("constructs a single-file Commons metadata request from a Wikidata image reference", () => {
  assert.equal(commonsFileTitle(sourceUrl), "File:City Museum.jpg");
  const url = commonsMetadataUrl(sourceUrl);
  assert.equal(url.origin, "https://commons.wikimedia.org");
  assert.equal(url.searchParams.get("titles"), "File:City Museum.jpg");
  assert.equal(url.searchParams.get("iiprop"), "url|mime|extmetadata");
  assert.equal(commonsMetadataUrl("https://evil.example/wiki/Special:FilePath/City.jpg"), null);
  assert.equal(commonsFileTitle("https://commons.wikimedia.org/wiki/Special:FilePath/../Other.jpg"), null);
});

test("screens supported metadata but never treats it as approval", () => {
  const screened = screenCommonsImage(sourceUrl, payload());
  assert.equal(screened.license, "CC BY");
  assert.equal(screened.licenseUrl, "https://creativecommons.org/licenses/by/4.0/");
  assert.equal(screened.author, undefined);
  assert.equal(screened.credit, undefined);
  assert.equal(approveCommonsImage(screened), null);
});

test("requires a human attestation and plain display credit", () => {
  const screened = screenCommonsImage(sourceUrl, payload());
  const review = { rightsConfirmed: true, author: "Photographer", credit: "Photographer / CC BY 4.0", reviewerId: "admin-123", reviewedAt: new Date() };
  const image = approveCommonsImage(screened, review);
  assert.equal(image.status, "approved");
  assert.equal(image.author, "Photographer");
  assert.equal(image.filePageUrl, "https://commons.wikimedia.org/wiki/File:City_Museum.jpg");
  assert.equal(approveCommonsImage(screened, { ...review, rightsConfirmed: false }), null);
  assert.equal(approveCommonsImage(screened, { ...review, author: "<b>unsafe</b>" }), null);
  assert.equal(approveCommonsImage(screened, { ...review, credit: "unsafe\ncredit" }), null);
});

test("ambiguous, unsuitable, or unrelated files fall back to no image", () => {
  const base = payload();
  assert.equal(screenCommonsImage(sourceUrl, payload({ mime: "image/svg+xml" })), null);
  assert.equal(screenCommonsImage(sourceUrl, payload({ descriptionurl: "https://commons.wikimedia.org/wiki/File:Other.jpg" })), null);
  assert.equal(screenCommonsImage(sourceUrl, payload({ extmetadata: { ...base.query.pages[0].imageinfo[0].extmetadata,
    LicenseShortName: { value: "CC BY-SA 4.0" } } })), null);
  assert.equal(screenCommonsImage(sourceUrl, payload({ extmetadata: { ...base.query.pages[0].imageinfo[0].extmetadata,
    Credit: undefined } })), null);
  assert.equal(screenCommonsImage(sourceUrl, { query: { pages: [] } }), null);
});

test("an approved image satisfies the canonical attraction record contract", async () => {
  const image = approveCommonsImage(screenCommonsImage(sourceUrl, payload()), {
    rightsConfirmed: true, author: "Photographer", credit: "Photographer / CC BY 4.0",
    reviewerId: "admin-123", reviewedAt: new Date(),
  });
  const attraction = new ExploreAttraction({
    cityId: "0123456789abcdef01234567", categoryKey: "museums",
    title: "City Museum", description: "Museum in the city",
    location: { type: "Point", coordinates: [-6.26, 53.35] },
    source: { provider: "wikidata", externalId: "Q123", fetchedAt: new Date() },
    image,
  });
  await attraction.validate();
  assert.equal(attraction.image.license, "CC BY");
  assert.equal(attraction.image.credit, "Photographer / CC BY 4.0");
  assert.equal(attraction.status, "draft");
});
