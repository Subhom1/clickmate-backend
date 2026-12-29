const MAX_RADIUS_KM = 25;
const MAX_RESULTS = 50;

/** Build a bounded candidate query. Results still require rights and editorial review. */
export const buildCandidateQuery = ({ longitude, latitude, radiusKm = 8, limit = 50 }) => {
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > MAX_RADIUS_KM ||
      !Number.isInteger(limit) || limit < 1 || limit > MAX_RESULTS) {
    throw new RangeError("Explore candidate search requires bounded coordinates, radius, and limit.");
  }

  return `SELECT DISTINCT ?place ?placeLabel ?location ?image WHERE {
  SERVICE wikibase:around {
    ?place wdt:P625 ?location.
    bd:serviceParam wikibase:center "Point(${longitude} ${latitude})"^^geo:wktLiteral;
                    wikibase:radius "${radiusKm}".
  }
  ?place wdt:P18 ?image; wdt:P31 ?type.
  VALUES ?type { wd:Q33506 wd:Q22698 wd:Q23413 wd:Q570116 }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} ORDER BY ?place LIMIT ${limit}`;
};
