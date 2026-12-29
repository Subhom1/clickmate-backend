import test from "node:test";
import assert from "node:assert/strict";
import { buildCandidateQuery } from "../../../../services/explore/buildCandidateQuery.js";

test("builds a bounded candidate query for a city center", () => {
  const query = buildCandidateQuery({ longitude: -6.2603, latitude: 53.3498 });
  assert.match(query, /Point\(-6\.2603 53\.3498\)/);
  assert.match(query, /wikibase:radius "8"/);
  assert.match(query, /VALUES \?type \{ wd:Q33506 wd:Q22698 wd:Q23413 wd:Q570116 \}/);
  assert.match(query, /ORDER BY \?place LIMIT 50$/);
  assert.match(query, /wdt:P18 \?image/);
});

test("permits an explicit smaller radius and limit", () => {
  const query = buildCandidateQuery({ longitude: -9.0568, latitude: 53.2707, radiusKm: 5, limit: 10 });
  assert.match(query, /wikibase:radius "5"/);
  assert.match(query, /LIMIT 10$/);
});

test("rejects unsafe or unbounded query input", () => {
  const valid = { longitude: -6.26, latitude: 53.35 };
  for (const invalid of [
    { longitude: 181 }, { latitude: -91 }, { radiusKm: 0 },
    { radiusKm: 26 }, { limit: 0 }, { limit: 51 },
    { longitude: "-6.26); DROP ALL" }, { limit: "10" },
  ]) {
    assert.throws(() => buildCandidateQuery({ ...valid, ...invalid }), RangeError);
  }
});
