import test from "node:test";
import assert from "node:assert/strict";
import { createWikidataClient } from "../../../../services/explore/wikidataClient.js";

const userAgent = "ClickMateExplore/1.0 (https://clickmate.example/contact)";
const bounds = { longitude: -6.2603, latitude: 53.3498, limit: 2 };
const ok = (bindings = []) => ({ ok: true, status: 200, json: async () => ({ results: { bindings } }) });
const error = (status, retryAfter = null) => ({
  ok: false, status, headers: { get: () => retryAfter },
});

test("fetches bounded candidates with an identifying User-Agent and timeout", async () => {
  const calls = [];
  const client = createWikidataClient({ userAgent, fetchImpl: async (...args) => { calls.push(args); return ok([{ place: { value: "Q1" } }]); } });
  const rows = await client.fetchCandidates(bounds);
  assert.equal(rows.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].origin, "https://query.wikidata.org");
  assert.match(calls[0][0].searchParams.get("query"), /LIMIT 2$/);
  assert.equal(calls[0][1].headers["User-Agent"], userAgent);
  assert.equal(calls[0][1].headers.Accept, "application/sparql-results+json");
  assert.ok(calls[0][1].signal instanceof AbortSignal);
});

test("serializes concurrent requests and spaces them apart", async () => {
  let release;
  let time = 0;
  const calls = [];
  const waits = [];
  const client = createWikidataClient({ userAgent, now: () => time,
    sleep: async (ms) => { waits.push(ms); time += ms; },
    fetchImpl: async () => {
      calls.push(time);
      if (calls.length === 1) return new Promise((resolve) => { release = resolve; });
      return ok();
    },
  });
  const first = client.fetchCandidates(bounds);
  const second = client.fetchCandidates(bounds);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  release(ok());
  await Promise.all([first, second]);
  assert.deepEqual(calls, [0, 1000]);
  assert.deepEqual(waits, [1000]);
});

test("respects a short Retry-After before one retry", async () => {
  let time = 0;
  const calls = [];
  const client = createWikidataClient({ userAgent, now: () => time,
    sleep: async (ms) => { time += ms; },
    fetchImpl: async () => { calls.push(time); return calls.length === 1 ? error(429, "2") : ok(); },
  });
  await client.fetchCandidates(bounds);
  assert.deepEqual(calls, [0, 2000]);
});

test("does not retry early when Retry-After exceeds the bounded wait", async () => {
  let calls = 0;
  const client = createWikidataClient({ userAgent, now: () => 0,
    fetchImpl: async () => { calls += 1; return error(429, "60"); },
  });
  await assert.rejects(client.fetchCandidates(bounds), (failure) => failure.code === "SOURCE_THROTTLED" && failure.retryAfterMs === 60000);
  await assert.rejects(client.fetchCandidates(bounds), (failure) => failure.code === "SOURCE_THROTTLED");
  assert.equal(calls, 1);
});

test("retries a network failure once but rejects malformed or oversized results", async () => {
  let calls = 0;
  const retrying = createWikidataClient({ userAgent, sleep: async () => {},
    fetchImpl: async () => { calls += 1; if (calls === 1) throw new Error("offline"); return ok(); },
  });
  await retrying.fetchCandidates(bounds);
  assert.equal(calls, 2);

  const malformed = createWikidataClient({ userAgent, fetchImpl: async () => ok([{}, {}, {}]) });
  await assert.rejects(malformed.fetchCandidates(bounds), (failure) => failure.code === "INVALID_RESPONSE");
});

test("does not retry a permanent HTTP error or invalid JSON", async () => {
  let calls = 0;
  const forbidden = createWikidataClient({ userAgent, fetchImpl: async () => { calls += 1; return error(403); } });
  await assert.rejects(forbidden.fetchCandidates(bounds), (failure) => failure.code === "SOURCE_RESPONSE");
  assert.equal(calls, 1);

  const invalidJson = createWikidataClient({ userAgent, fetchImpl: async () => ({
    ok: true, status: 200, json: async () => { throw new SyntaxError("invalid"); },
  }) });
  await assert.rejects(invalidJson.fetchCandidates(bounds), (failure) => failure.code === "INVALID_RESPONSE");
});

test("rejects unsafe settings and invalid searches before any source request", async () => {
  assert.throws(() => createWikidataClient({ userAgent: "curl" }), TypeError);
  assert.throws(() => createWikidataClient({ userAgent, timeoutMs: 60000 }), RangeError);
  let calls = 0;
  const client = createWikidataClient({ userAgent, fetchImpl: async () => { calls += 1; return ok(); } });
  await assert.rejects(client.fetchCandidates({ ...bounds, radiusKm: 100 }), RangeError);
  assert.equal(calls, 0);
});
