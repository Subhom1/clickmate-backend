# Local Explore API contract

This document defines the next Explore protocol. The rejection rule in
"Current release" and canonical record schemas are implemented. Catalog
endpoints, ingestion, and local matching are separate implementation tasks;
clients must not send local fields until those tasks are deployed across the
backend fleet.

## Current release

`GET /explore` still returns curated categories and `{ text, imgUrl }` items.
`submit_keyword` still matches the category `query` and optional date/time.
The selected card is an idea shown by the client, not a match constraint. The
socket now rejects unknown fields, including `cityId`, `attractionId`, and
`searchScope`, with `{ code: "UNSUPPORTED_SEARCH_FIELD", message }` before
replacing any active search. Clients connected to an upgraded server can
detect unsupported fields instead of receiving a misleading category-only match.

## Canonical identity and catalog

City and attraction IDs are ClickMate-owned, lowercase 24-character hexadecimal
ObjectId strings. Provider IDs remain separate. A city has an ID, display name,
region and country, and an `active` or unavailable status. An attraction has an
ID, one `cityId`, a category key, title, display description, source and update
time, status, and image URL with attribution and usage metadata. A removed or
paused record cannot start a new local search. These are place records; they do
not contain a user's location or attendance.

`explore_cities` and `explore_attractions` are separate from the legacy
`explore` collection. A city has a unique lowercase key such as `ie-dublin` and
starts `unavailable`. An attraction starts `draft`, belongs to a city ObjectId,
and has a validated GeoJSON point `[longitude, latitude]`. Its source has a
provider (`wikidata` or `manual`), external ID, and fetch timestamp; a unique
compound index on provider and external ID rejects duplicate provider places.
Attraction IDs never derive from that provider ID. An image is optional. When
present, it requires a reviewed HTTPS asset URL, file-page URL, author, credit,
license, license URL, review time, and reviewer ID. `removed` image status means
the future catalog must not return its URL. These schemas do not publish or
ingest records, and model validation alone does not verify a Commons license or
enforce cross-document city membership. The ingestion and catalog tasks must
handle both before any record becomes visible.

The first ingestion step provides only `buildCandidateQuery`: a bounded
Wikidata query for image-bearing museums, parks, castles, and tourist
attractions near a supplied city center. It caps the radius at 25 km and the
result count at 50. `createWikidataClient` now executes that query server-side
with one serialized request stream per client instance, a one-second request
gap, an eight-second default timeout, and at most one retry. It identifies the
operator and honors `Retry-After`; a longer wait is reported as throttled
instead of retried early. The ingestion job must reuse one client instance and
decide when to retry a throttled city. The client returns unreviewed candidate
rows only; it does not approve image rights, write records, or serve user
requests. `commonsImageReview` now builds a single-file Commons metadata
request, screens only an initial CC0, Public Domain, or CC BY 4.0 allowlist,
and requires a trusted admin to confirm rights and supply plain-text author
and credit before producing a schema-compatible image. Missing, inconsistent,
or unsupported metadata produces no image, so the future catalog must show a
placeholder. The API response is not proof of rights: [Commons warns that much
metadata is not machine-readable](https://commons.wikimedia.org/wiki/Help:Machine-readable_data)
and [asks reusers to verify each file](https://commons.wikimedia.org/wiki/Commons:Reuse).
The admin workflow must review the file page and other rights, such as a
recognizable person's privacy, and retain the review before persistence.
`createAttractionDraftWriter` now performs an idempotent, insert-only draft
upsert by provider and external ID. It requires an active canonical city,
validates the draft schema, preserves the ClickMate ID and existing content,
rejects an attempt to move a source place to another city, and never revives a
removed record. The provider-identity unique index must exist before concurrent
ingestion; the MongoDB integration test exercises that index. City membership
here means a valid active city ID and a stable assignment. Geographic accuracy
still needs editorial review. This writer never publishes an attraction or
copies unreviewed image metadata. Editorial approval is described below;
refresh operations remain before the catalog can be served. See the
[Wikidata Query Service limits](https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual)
before connecting this client to a scheduled job.

`createAttractionApprover` is the trusted editorial publication boundary. It
requires an active city, an unchanged draft in that city, a dated editor
confirmation of the city and content, and either a Commons file that passes
metadata screening plus a human rights attestation or an explicit placeholder
decision. It stores the editor, review time, and image decision. The draft's
status and update time are checked in the publication write so a concurrent
edit or removal cannot be overwritten. Active records require matching review
metadata under document validation. This service is not exposed as a public
endpoint; a future admin workflow must authenticate and authorize editors and
retain the evidence behind their attestations. No catalog endpoint is enabled
by this step. The future catalog must also check city availability at read time
because a city can become unavailable after a place is approved.

The versioned read API will be `GET /explore/v2/cities` and
`GET /explore/v2/attractions?cityId=<id>&cursor=<cursor>&limit=<n>`. Both use
bounded pagination and return `items` plus `nextCursor` (null at the end).
Attraction items include their stable ID, city ID, display fields, status, and
image attribution. Invalid IDs and cursors have typed 400 responses; unknown
or unavailable cities have typed 404 or 410 responses; service failures use
503 without turning a failed fetch into an empty catalog. `/explore` remains
available for older clients. Provider selection, image rights, data fields,
limits, and cursor encoding will be finalized in the catalog tasks.

## Local search request

An authenticated `submit_keyword` retains `userId`, normalized nonempty
`query`, and independently optional date/time fields under the existing
schedule contract. Local requests add one of these explicit modes:

| `searchScope` | Required IDs | Meaning |
| --- | --- | --- |
| omitted | neither ID | Legacy category search, unrestricted by city or attraction. |
| `city` | `cityId` | Open to any active attraction in that city; no `attractionId`. |
| `attraction` | `cityId`, `attractionId` | Proposes that active attraction in its recorded city. |

An attraction ID must resolve to an active record in the selected active city,
and its canonical category key must equal the submitted `query`.
Malformed IDs, missing IDs, an attraction in another city, an unavailable
record, or an unsupported scope produce typed errors before the search replaces
an existing attempt. The server resolves IDs from canonical records; the client
cannot supply a place title, provider ID, image URL, coordinates, or city name
as authority. `query` remains a category preference and the existing similarity
and schedule gates still apply.

## Matching and result

Two attraction searches can pair only when both select the same attraction.
Two city-wide searches can pair in the same city and choose a place together.
A city-wide search can pair with an attraction search in that city because the
city-wide participant is open to any place; the result must show the proposed
attraction to both participants. Cross-city searches cannot pair. A local
search cannot pair with a legacy category-only search, because the legacy
request never agreed to a city. `localExploreScopesCompatible` specifies this
geographic gate; it does not replace text, schedule, identity, or lifecycle
checks. Result payloads must carry stable city and optional attraction IDs
when this matching path is implemented.

## Migration and privacy

Records without `searchScope` or IDs remain legacy records and can match only
other legacy records. A malformed record containing an ID without a valid scope
is incompatible with every search. Newer clients keep legacy search available.
Old backend instances can silently ignore new fields, so a client capability
check against one instance is insufficient: deploy the rejection rule and then
the complete local implementation to every instance before enabling local
requests. On rollback, disable local requests and drain local search records
before older matching code serves traffic.

The client requires a manually chosen city only for local discovery. Precise
device coordinates remain optional and are not part of this contract. Do not
log selected places with user IDs outside the short-lived search lifecycle.

## Testable boundary in this PR

`utils/localExploreContract.js` validates canonical IDs, active city and
attraction membership, and local scope compatibility using supplied records.
It is a contract helper for the future catalog and search tasks; the current
socket does not call it or accept local fields. Socket tests assert that local
fields are rejected today and that legacy date/time requests still work.
