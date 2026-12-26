const ID_PATTERN = /^[0-9a-f]{24}$/;

export class LocalExploreContractError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const isCanonicalExploreId = (value) =>
  typeof value === "string" && ID_PATTERN.test(value);

// Records are supplied by the catalog layer. No local search can be accepted
// until both IDs resolve to active, canonical records in the same city.
export const validateLocalExploreSelection = (selection, { city, attraction } = {}) => {
  const { searchScope, cityId, attractionId, query } = selection ?? {};
  if (searchScope !== "city" && searchScope !== "attraction") {
    throw new LocalExploreContractError("INVALID_SCOPE", "Choose a local search mode.");
  }
  if (!isCanonicalExploreId(cityId)) {
    throw new LocalExploreContractError("INVALID_CITY_ID", "Choose a valid city.");
  }
  if (searchScope === "city" && attractionId != null) {
    throw new LocalExploreContractError("INVALID_SCOPE", "City-wide search cannot select an attraction.");
  }
  if (searchScope === "attraction" && !isCanonicalExploreId(attractionId)) {
    throw new LocalExploreContractError("INVALID_ATTRACTION_ID", "Choose a valid attraction.");
  }
  if (!city || String(city._id) !== cityId || city.status !== "active") {
    throw new LocalExploreContractError("CITY_UNAVAILABLE", "This city is unavailable.");
  }
  if (searchScope === "attraction" &&
      (!attraction || String(attraction._id) !== attractionId ||
       String(attraction.cityId) !== cityId || attraction.status !== "active" ||
       attraction.categoryKey !== query)) {
    throw new LocalExploreContractError("ATTRACTION_UNAVAILABLE", "This attraction is unavailable in the selected city.");
  }
  return { searchScope, cityId, attractionId: searchScope === "attraction" ? attractionId : null };
};

// This is the location gate only. Text similarity and schedule overlap are
// separate requirements. Legacy records without scope stay in the legacy pool.
const validScopedRecord = (record) => {
  const scope = record.searchScope ?? "legacy";
  if (scope === "legacy") return record.searchScope == null && record.cityId == null && record.attractionId == null;
  if (!isCanonicalExploreId(record.cityId)) return false;
  if (scope === "city") return record.attractionId == null;
  return scope === "attraction" && isCanonicalExploreId(record.attractionId);
};

export const localExploreScopesCompatible = (left, right) => {
  if (!left || !right || !validScopedRecord(left) || !validScopedRecord(right)) return false;
  const leftScope = left.searchScope ?? "legacy";
  const rightScope = right.searchScope ?? "legacy";
  if (leftScope === "legacy" || rightScope === "legacy") {
    return leftScope === "legacy" && rightScope === "legacy";
  }
  if (left.cityId !== right.cityId) return false;
  if (leftScope === "city" && rightScope === "city") return true;
  if (leftScope === "city" && rightScope === "attraction") return true;
  if (leftScope === "attraction" && rightScope === "city") return true;
  return leftScope === "attraction" && rightScope === "attraction" &&
    left.attractionId === right.attractionId;
};
