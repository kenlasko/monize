/**
 * "Sender matches payee" (docs/specs/delivery-tracking.md section 6). Pure:
 * hosts in, a yes or no out. `carrierForDomain` uses the same rule, so a
 * carrier's mail from any of its sub-domains or country sites is known.
 */

/**
 * The second-level labels that, before a two-letter country code, make a
 * two-label public suffix: `amazon.co.uk`, `example.com.au`, `shop.ne.jp`.
 */
const SECOND_LEVEL_LABELS: ReadonlySet<string> = new Set([
  "co",
  "com",
  "org",
  "net",
  "ac",
  "gov",
  "edu",
  "ne",
  "or",
]);

/** A brand label shorter than this (`hp`, `x`) is too common to identify a shop across TLDs. */
export const MIN_BRAND_LABEL_LENGTH = 3;

const COUNTRY_CODE = /^[a-z]{2}$/;

/**
 * A host as compared: trimmed, lower case, without a trailing dot or a leading
 * `www.`. An empty string when nothing is left.
 */
export function normalizeHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/^www\./, "");
}

/**
 * The host of a payee's website (`payees.website`), which is stored as an
 * absolute URL but may be a bare domain on an older row; null when it does
 * not parse or has no host.
 */
export function hostOfWebsite(website: string | null): string | null {
  const value = website?.trim() ?? "";
  if (value === "") return null;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    const host = normalizeHost(url.hostname);
    return host === "" ? null : host;
  } catch {
    return null;
  }
}

/**
 * The label left of the public suffix (`bestbuy` for `email.bestbuy.com`,
 * `amazon` for `amazon.co.uk`), or null when the host is only a suffix.
 * The suffix is the last label, or the last two when a two-letter country
 * code follows one of `SECOND_LEVEL_LABELS`.
 */
export function brandLabel(host: string): string | null {
  const labels = normalizeHost(host)
    .split(".")
    .filter((label) => label !== "");
  const last = labels.length - 1;
  const suffixLength =
    labels.length >= 2 &&
    COUNTRY_CODE.test(labels[last]) &&
    SECOND_LEVEL_LABELS.has(labels[last - 1])
      ? 2
      : 1;
  const index = labels.length - suffixLength - 1;
  return index >= 0 ? labels[index] : null;
}

/** `host` equals `domain` or is a sub-domain of it (both already normalized). */
export function isSameOrSubdomain(host: string, domain: string): boolean {
  return domain !== "" && (host === domain || host.endsWith(`.${domain}`));
}

/**
 * Whether two hosts belong to one sender: after normalizing, one equals the
 * other or is a dot-suffix of it (`shipment-tracking.amazon.ca` and
 * `amazon.ca`), or their brand labels are equal and at least
 * `MIN_BRAND_LABEL_LENGTH` characters (`email.bestbuy.com` and `bestbuy.ca`).
 * A host that is only a public suffix matches nothing.
 */
export function domainsMatch(a: string, b: string): boolean {
  const left = normalizeHost(a);
  const right = normalizeHost(b);
  const brand = brandLabel(left);
  // A bare public suffix (`com`, `co.uk`) is nobody's domain, and every host
  // would be a sub-domain of it.
  if (brand === null || brandLabel(right) === null) return false;
  if (isSameOrSubdomain(left, right) || isSameOrSubdomain(right, left)) {
    return true;
  }
  return brand.length >= MIN_BRAND_LABEL_LENGTH && brand === brandLabel(right);
}
