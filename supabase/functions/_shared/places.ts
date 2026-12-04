// Google Places API (New) adapter. Docs: https://developers.google.com/maps/documentation/places/web-service/text-search
import { normalizeName, toE164, websiteDomain, socialLinkFromUrl, dedupKey } from "./normalize.ts";

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";

// Only the fields LeadFinder uses. Phone, website and rating fields are billed at a higher SKU.
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.addressComponents",
  "places.location",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.types",
  "places.primaryType",
  "places.primaryTypeDisplayName",
  "places.rating",
  "places.userRatingCount",
  "places.businessStatus",
  "places.googleMapsUri",
  "nextPageToken",
].join(",");

export interface PlacesPlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  addressComponents?: { longText: string; shortText: string; types: string[] }[];
  location?: { latitude: number; longitude: number };
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  types?: string[];
  primaryType?: string;
  primaryTypeDisplayName?: { text: string };
  rating?: number;
  userRatingCount?: number;
  businessStatus?: string;
  googleMapsUri?: string;
}

export interface PlacesPage { places: PlacesPlace[]; nextPageToken?: string }

export class PlacesError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function textSearch(apiKey: string, params: { textQuery: string; includedType?: string; pageToken?: string }): Promise<PlacesPage> {
  const body: Record<string, unknown> = { textQuery: params.textQuery, pageSize: 20, regionCode: "US" };
  if (params.includedType) body.includedType = params.includedType;
  if (params.pageToken) body.pageToken = params.pageToken;

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": FIELD_MASK },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const text = await res.text();
    let message = `Google Places returned ${res.status}`;
    try { message = JSON.parse(text)?.error?.message ?? message; } catch { /* keep default */ }
    throw new PlacesError(res.status, message);
  }
  const data = await res.json();
  return { places: data.places ?? [], nextPageToken: data.nextPageToken };
}

/** A lead built only from what Google returned. Nothing is guessed. */
export interface LeadCandidate {
  business_name: string;
  normalized_name: string;
  categories: string[];
  address_line: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  phone_e164: string | null;
  website: string | null;
  website_domain: string | null;
  social_links: Record<string, string>;
  rating: number | null;
  review_count: number | null;
  business_status: string | null;
  google_place_id: string;
  dedup_key: string;
  primary_source: "google_places";
  source_url: string | null;
  raw: PlacesPlace;
}

function component(p: PlacesPlace, type: string, short = false): string | null {
  const c = p.addressComponents?.find((a) => a.types.includes(type));
  return c ? (short ? c.shortText : c.longText) : null;
}

export function toCandidate(p: PlacesPlace): LeadCandidate | null {
  const name = p.displayName?.text?.trim();
  if (!name || !p.id) return null;
  if (p.businessStatus === "CLOSED_PERMANENTLY") return null;

  const streetNumber = component(p, "street_number");
  const route = component(p, "route");
  const subpremise = component(p, "subpremise");
  const address = [streetNumber, route].filter(Boolean).join(" ") + (subpremise ? ` #${subpremise}` : "");
  const city = component(p, "locality") ?? component(p, "sublocality") ?? component(p, "postal_town");
  const state = component(p, "administrative_area_level_1", true);
  const zip = component(p, "postal_code");
  const phone = p.nationalPhoneNumber ?? p.internationalPhoneNumber ?? null;
  const phoneE164 = toE164(phone);
  const domain = websiteDomain(p.websiteUri);

  return {
    business_name: name,
    normalized_name: normalizeName(name),
    categories: p.types ?? [],
    address_line: address.trim() || null,
    city,
    state: state && /^[A-Z]{2}$/.test(state) ? state : null,
    zip,
    latitude: p.location?.latitude ?? null,
    longitude: p.location?.longitude ?? null,
    phone,
    phone_e164: phoneE164,
    website: domain ? p.websiteUri ?? null : null,
    website_domain: domain,
    social_links: domain ? {} : socialLinkFromUrl(p.websiteUri),
    rating: typeof p.rating === "number" ? p.rating : null,
    review_count: typeof p.userRatingCount === "number" ? p.userRatingCount : null,
    business_status: p.businessStatus ?? null,
    google_place_id: p.id,
    dedup_key: dedupKey({ name, phoneE164, domain, zip, city, state }),
    primary_source: "google_places",
    source_url: p.googleMapsUri ?? null,
    raw: p,
  };
}
