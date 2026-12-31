const COMMONS_HOST = "commons.wikimedia.org";
const FILE_PATH = "/wiki/Special:FilePath/";
const LICENSES = new Map([
  ["https://creativecommons.org/publicdomain/zero/1.0", { name: "CC0", shortNames: ["CC0", "CC0 1.0"] }],
  ["https://creativecommons.org/publicdomain/mark/1.0", { name: "Public Domain", shortNames: ["Public domain"] }],
  ["https://creativecommons.org/licenses/by/4.0", { name: "CC BY", shortNames: ["CC BY 4.0"] }],
]);

const httpsUrl = (value, host) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === host ? url.href : null;
  } catch { return null; }
};

export const commonsFileTitle = (imageFileUrl) => {
  try {
    const url = new URL(imageFileUrl);
    if (!new Set(["http:", "https:"]).has(url.protocol) || url.hostname !== COMMONS_HOST ||
        !url.pathname.startsWith(FILE_PATH) || url.search || url.hash) return null;
    const filename = decodeURIComponent(url.pathname.slice(FILE_PATH.length)).replaceAll("_", " ");
    if (!filename || filename.length > 240 || filename.includes("/") || filename.includes("<") || filename.includes(">")) return null;
    return `File:${filename}`;
  } catch { return null; }
};

export const commonsMetadataUrl = (imageFileUrl) => {
  const title = commonsFileTitle(imageFileUrl);
  if (!title) return null;
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  for (const [key, value] of Object.entries({
    action: "query", format: "json", formatversion: "2", prop: "imageinfo",
    iiprop: "url|mime|extmetadata", titles: title,
  })) url.searchParams.set(key, value);
  return url;
};

const metadataValue = (metadata, key) => metadata?.[key]?.value;
const hasSourceText = (value) => typeof value === "string" && value.trim().length > 0;

/** Metadata is a screening aid; no image is approved without a human review. */
export const screenCommonsImage = (imageFileUrl, payload) => {
  const title = commonsFileTitle(imageFileUrl);
  const pages = payload?.query?.pages;
  const page = Array.isArray(pages) && pages.length === 1 ? pages[0] : null;
  const info = page?.imageinfo?.[0];
  if (!title || page?.title?.replaceAll("_", " ") !== title || !info) return null;
  if (!["image/jpeg", "image/png", "image/webp"].includes(info.mime)) return null;
  const assetUrl = httpsUrl(info.url, "upload.wikimedia.org");
  const filePageUrl = httpsUrl(info.descriptionurl, COMMONS_HOST);
  if (!assetUrl || !filePageUrl) return null;
  try {
    if (decodeURIComponent(new URL(filePageUrl).pathname.slice("/wiki/".length)).replaceAll("_", " ") !== title) return null;
  } catch { return null; }
  const metadata = info.extmetadata;
  const rawLicenseUrl = metadataValue(metadata, "LicenseUrl");
  const licenseUrl = typeof rawLicenseUrl === "string" ? rawLicenseUrl.replace(/\/$/, "") : null;
  const license = LICENSES.get(licenseUrl);
  if (!license || !license.shortNames.includes(metadataValue(metadata, "LicenseShortName")) ||
      !hasSourceText(metadataValue(metadata, "Artist")) ||
      !hasSourceText(metadataValue(metadata, "Credit"))) return null;
  return { title, assetUrl, filePageUrl, license: license.name, licenseUrl: `${licenseUrl}/` };
};

const plainText = (value, maxLength) => typeof value === "string" &&
  value.trim().length > 0 && value.trim().length <= maxLength && !/[<>\u0000-\u001f]/.test(value);

/** Only a trusted admin workflow may provide the attestation. Null means use a placeholder. */
export const approveCommonsImage = (screened, review) => {
  if (!screened || review?.rightsConfirmed !== true ||
      !plainText(review.author, 500) || !plainText(review.credit, 1000) ||
      !/^[a-zA-Z0-9._-]{3,100}$/.test(review.reviewerId ?? "") ||
      !(review.reviewedAt instanceof Date) || !Number.isFinite(review.reviewedAt.getTime()) ||
      review.reviewedAt.getTime() > Date.now()) return null;
  return {
    url: screened.assetUrl, filePageUrl: screened.filePageUrl,
    author: review.author.trim(), credit: review.credit.trim(),
    license: screened.license, licenseUrl: screened.licenseUrl,
    reviewedAt: review.reviewedAt, reviewerId: review.reviewerId, status: "approved",
  };
};
