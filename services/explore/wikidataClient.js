import { buildCandidateQuery } from "./buildCandidateQuery.js";

const ENDPOINT = "https://query.wikidata.org/sparql";
const REQUEST_GAP_MS = 1000;
const MAX_RETRY_WAIT_MS = 5000;

export class WikidataClientError extends Error {
  constructor(code, message, retryAfterMs = null) {
    super(message);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

const retryAfterMs = (header, now) => {
  if (header == null) return REQUEST_GAP_MS;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) && seconds >= 0
    ? seconds * 1000 : Date.parse(header) - now();
  return Number.isFinite(delay) && delay >= 0 ? delay : null;
};

/** Server-only candidate fetcher. Its output is never approved catalog content. */
export const createWikidataClient = ({
  userAgent, fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now, timeoutMs = 8000,
}) => {
  if (!/^ClickMateExplore\/\S+ \((https:\/\/[^)\s]+|[^)\s]+@[^)\s]+)\)$/.test(userAgent ?? "")) {
    throw new TypeError("Wikidata requests require a contactable ClickMateExplore User-Agent.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
    throw new RangeError("Wikidata request timeout must be between 100 and 30000 ms.");
  }

  let queue = Promise.resolve();
  let nextRequestAt = 0;
  const request = async (bounds) => {
    const query = buildCandidateQuery(bounds);
    const url = new URL(ENDPOINT);
    url.searchParams.set("query", query);
    url.searchParams.set("format", "json");

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const gap = Math.max(0, nextRequestAt - now());
      if (gap > MAX_RETRY_WAIT_MS) {
        throw new WikidataClientError("SOURCE_THROTTLED", "Wikidata is temporarily unavailable.", gap);
      }
      if (gap) await sleep(gap);
      nextRequestAt = now() + REQUEST_GAP_MS;

      let response;
      try {
        response = await fetchImpl(url, {
          headers: { Accept: "application/sparql-results+json", "User-Agent": userAgent },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        if (attempt === 0) {
          await sleep(REQUEST_GAP_MS);
          continue;
        }
        throw new WikidataClientError("SOURCE_UNAVAILABLE", "Wikidata candidate request failed.");
      }

      if (response.status === 429 || response.status === 503) {
        const delay = retryAfterMs(response.headers?.get("retry-after"), now);
        if (delay !== null) nextRequestAt = Math.max(nextRequestAt, now() + delay);
        if (attempt === 0 && delay !== null && delay <= MAX_RETRY_WAIT_MS) {
          await sleep(delay);
          continue;
        }
        throw new WikidataClientError("SOURCE_THROTTLED", "Wikidata is temporarily unavailable.", delay);
      }
      if (!response.ok) {
        throw new WikidataClientError("SOURCE_RESPONSE", `Wikidata returned HTTP ${response.status}.`);
      }
      let payload;
      try { payload = await response.json(); } catch {
        throw new WikidataClientError("INVALID_RESPONSE", "Wikidata returned invalid JSON.");
      }
      const rows = payload?.results?.bindings;
      if (!Array.isArray(rows) || rows.length > (bounds.limit ?? 50)) {
        throw new WikidataClientError("INVALID_RESPONSE", "Wikidata returned an invalid candidate set.");
      }
      return rows;
    }
  };

  return {
    fetchCandidates(bounds) {
      const pending = queue.then(() => request(bounds));
      queue = pending.catch(() => {});
      return pending;
    },
  };
};
