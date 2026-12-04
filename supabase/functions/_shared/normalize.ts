// Pure normalization helpers used for deduplication and display.

const NAME_STOPWORDS = /\b(llc|l\.l\.c|inc|incorporated|corp|corporation|co|company|ltd|limited|pllc|pa|p\.a|the)\b\.?/g;

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(NAME_STOPWORDS, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** US/Canada numbers to E.164 (+1XXXXXXXXXX). Returns null when not a plausible NANP number. */
export function toE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10) return null;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return null;
  return `+1${digits}`;
}

const SOCIAL_HOSTS = ["facebook.com", "instagram.com", "linkedin.com", "twitter.com", "x.com", "yelp.com", "tiktok.com", "youtube.com"];

/** Registrable-ish domain of a business website; null for social/listing pages, which are not the business's own site. */
export function websiteDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (SOCIAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    return host;
  } catch {
    return null;
  }
}

export function socialLinkFromUrl(url: string | null | undefined): Record<string, string> {
  if (!url) return {};
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    for (const h of SOCIAL_HOSTS) {
      if (host === h || host.endsWith(`.${h}`)) return { [h.split(".")[0]]: url };
    }
  } catch { /* ignore */ }
  return {};
}

/**
 * Dedup key. Strongest identifier first: phone, then website domain, then name + ZIP.
 * Two records with the same key are treated as the same business.
 */
export function dedupKey(input: { name: string; phoneE164?: string | null; domain?: string | null; zip?: string | null; city?: string | null; state?: string | null }): string {
  if (input.phoneE164) return `phone:${input.phoneE164}`;
  if (input.domain) return `domain:${input.domain}`;
  const loc = input.zip ?? `${(input.city ?? "").toLowerCase()}-${input.state ?? ""}`;
  return `name:${normalizeName(input.name)}|${loc}`;
}

export function emailIsValid(email: string): boolean {
  return /^[^\s@<>()[\]\\,;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(email) && email.length <= 254;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
