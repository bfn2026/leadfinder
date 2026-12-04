// POST /leadfinder-search
// Finds real businesses through Google Places, deduplicates them and saves new ones as leads.
// Returns how many were requested, how many were actually found, and how many were new.
import { z } from "npm:zod@4.1.12";
import { handle, json, readJson, HttpError, requireEnv } from "../_shared/http.ts";
import { requireMember, rateLimit, audit } from "../_shared/auth.ts";
import { parseQuery } from "../_shared/query.ts";
import { industryByKey, FUNDING_CATEGORIES } from "../_shared/industries.ts";
import { findState, largestCities, stateFromLocation } from "../_shared/geo.ts";
import { textSearch, toCandidate, PlacesError, type LeadCandidate } from "../_shared/places.ts";
import { rulesScore, band, fundingPotential } from "../_shared/scoring.ts";

const Body = z.object({
  query: z.string().max(500).optional(),
  industry: z.string().max(60).optional(),
  businessType: z.string().max(80).optional(),
  fundingCategories: z.array(z.enum(Object.keys(FUNDING_CATEGORIES) as [string, ...string[]])).max(8).optional(),
  state: z.string().max(40).optional(),
  city: z.string().max(80).optional(),
  zip: z.string().regex(/^\d{5}$/).optional(),
  count: z.number().int().min(1).max(1000).optional(),
  minReviews: z.number().int().min(0).max(100000).optional(),
  requirePhone: z.boolean().optional(),
  requireWebsite: z.boolean().optional(),
});

const TIME_BUDGET_MS = 110_000;
const MAX_API_CALLS = 120;

Deno.serve(handle(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "Use POST");
  const caller = await requireMember(req, "manager");
  const { db, userId } = caller;
  await rateLimit(db, `search:${userId}`, 12, 3600);

  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Invalid search", parsed.error.issues);
  const b = parsed.data;
  const pq = b.query ? parseQuery(b.query) : null;

  const industry = industryByKey(b.industry ?? pq?.industryKey ?? null);
  const businessType = b.businessType?.trim() || pq?.freeTextIndustry || null;
  const searchPhrase = businessType ?? industry?.placesQuery;
  if (!searchPhrase) throw new HttpError(400, "Tell me what kind of business to look for (industry or business type).");

  const count = b.count ?? pq?.count ?? 50;
  const zip = b.zip ?? pq?.zip ?? null;
  const city = b.city?.trim() || pq?.city || null;
  const state = findState(b.state ?? pq?.stateAbbr ?? null) ?? (city ? stateFromLocation(city) : null);
  if (!zip && !city && !state) throw new HttpError(400, "Add a location: a state, a city, or a ZIP code.");
  const fundingCategories = b.fundingCategories ?? pq?.fundingCategories ?? [];

  // Places returns at most 60 results per query, so a state-wide search is split into city searches.
  let locations: string[];
  if (zip) locations = [zip];
  else if (city) locations = [state ? `${city}, ${state.abbr}` : city];
  else {
    const want = Math.min(60, Math.ceil(count / 30) + 4);
    const cities = await largestCities(state!, want, Deno.env.get("CENSUS_API_KEY") ?? undefined);
    locations = cities.length ? cities.map((c) => `${c}, ${state!.abbr}`) : [state!.name];
  }

  const { data: search, error: sErr } = await db.from("lf_searches").insert({
    created_by: userId,
    query_text: b.query ?? null,
    industry: industry?.key ?? null,
    business_type: businessType,
    funding_category: fundingCategories.join(",") || null,
    location: zip ?? city ?? state?.name ?? null,
    filters: { minReviews: b.minReviews ?? null, requirePhone: !!b.requirePhone, requireWebsite: !!b.requireWebsite, locations },
    providers: ["google_places"],
    requested_count: count,
  }).select("id").single();
  if (sErr) throw new HttpError(500, "Could not start the search", sErr.message);

  const apiKey = requireEnv("GOOGLE_PLACES_API_KEY");
  const started = Date.now();
  const seenPlace = new Set<string>();
  const seenKey = new Set<string>();
  const matched: LeadCandidate[] = [];
  let apiCalls = 0;
  let stopReason: string | null = null;

  outer: for (const loc of locations) {
    let pageToken: string | undefined;
    for (let page = 0; page < 3; page++) {
      if (matched.length >= count) break outer;
      if (Date.now() - started > TIME_BUDGET_MS) { stopReason = "time limit reached"; break outer; }
      if (apiCalls >= MAX_API_CALLS) { stopReason = "per-search API call limit reached"; break outer; }
      let res;
      try {
        res = await textSearch(apiKey, { textQuery: `${searchPhrase} in ${loc}`, includedType: businessType ? undefined : industry?.placesType, pageToken });
      } catch (err) {
        if (err instanceof PlacesError && (err.status === 401 || err.status === 403)) {
          await db.from("lf_searches").update({ status: "failed", message: err.message, finished_at: new Date().toISOString(), api_calls: apiCalls }).eq("id", search.id);
          throw new HttpError(502, `Google Places rejected the API key: ${err.message}`);
        }
        console.error("Places error", String(err));
        stopReason = `Google Places error on "${loc}"`;
        break;
      }
      apiCalls++;
      for (const p of res.places) {
        const c = toCandidate(p);
        if (!c || seenPlace.has(c.google_place_id) || seenKey.has(c.dedup_key)) continue;
        seenPlace.add(c.google_place_id);
        seenKey.add(c.dedup_key);
        if (state && c.state && c.state !== state.abbr) continue;
        if (zip && c.zip && c.zip !== zip) continue;
        if (b.requirePhone && !c.phone_e164) continue;
        if (b.requireWebsite && !c.website_domain) continue;
        if (b.minReviews != null && (c.review_count ?? 0) < b.minReviews) continue;
        matched.push(c);
        if (matched.length >= count) break;
      }
      if (!res.nextPageToken) break;
      pageToken = res.nextPageToken;
    }
  }

  // Deduplicate against leads already saved: same Google place, phone, website domain or dedup key.
  const existing = new Set<string>();
  const chunks = <T,>(arr: T[], n: number) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
  for (const part of chunks(matched, 100)) {
    const ids = part.map((c) => c.google_place_id);
    const phones = part.map((c) => c.phone_e164).filter(Boolean) as string[];
    const domains = part.map((c) => c.website_domain).filter(Boolean) as string[];
    const keys = part.map((c) => c.dedup_key);
    const [a, p, d, k] = await Promise.all([
      db.from("lf_leads").select("google_place_id").in("google_place_id", ids),
      phones.length ? db.from("lf_leads").select("phone_e164").in("phone_e164", phones) : Promise.resolve({ data: [] }),
      domains.length ? db.from("lf_leads").select("website_domain").in("website_domain", domains) : Promise.resolve({ data: [] }),
      db.from("lf_leads").select("dedup_key").in("dedup_key", keys),
    ]);
    for (const r of a.data ?? []) existing.add(`place:${r.google_place_id}`);
    for (const r of p.data ?? []) existing.add(`phone:${r.phone_e164}`);
    for (const r of d.data ?? []) existing.add(`domain:${r.website_domain}`);
    for (const r of k.data ?? []) existing.add(`key:${r.dedup_key}`);
  }
  const isDup = (c: LeadCandidate) =>
    existing.has(`place:${c.google_place_id}`) || existing.has(`key:${c.dedup_key}`) ||
    (c.phone_e164 && existing.has(`phone:${c.phone_e164}`)) || (c.website_domain && existing.has(`domain:${c.website_domain}`));
  const fresh = matched.filter((c) => !isDup(c));
  const duplicates = matched.length - fresh.length;

  const now = new Date().toISOString();
  const newIds: string[] = [];
  for (const part of chunks(fresh, 50)) {
    const rows = part.map((c) => {
      const rules = rulesScore({
        industry: industry?.key ?? null, business_status: c.business_status, review_count: c.review_count, rating: c.rating,
        years_in_business: null, phone_e164: c.phone_e164, website_domain: c.website_domain, email: null, contact_name: null,
        city: c.city, state: c.state, verification_status: "partial", source_count: 1, funding_categories: fundingCategories, signals: [],
      });
      return {
        lead: {
          business_name: c.business_name, normalized_name: c.normalized_name, industry: industry?.key ?? null, business_type: businessType,
          categories: c.categories, address_line: c.address_line, city: c.city, state: c.state, zip: c.zip,
          latitude: c.latitude, longitude: c.longitude, phone: c.phone, phone_e164: c.phone_e164,
          website: c.website, website_domain: c.website_domain, social_links: c.social_links,
          rating: c.rating, review_count: c.review_count, business_status: c.business_status,
          funding_categories: fundingCategories, score: rules.score, score_band: band(rules.score), funding_potential: fundingPotential(rules.score),
          verification_status: "partial", primary_source: "google_places", google_place_id: c.google_place_id, dedup_key: c.dedup_key,
          search_id: search.id, owner_id: userId, source_refreshed_at: now,
        },
        rules, c,
      };
    });
    const { data: inserted, error } = await db.from("lf_leads").upsert(rows.map((r) => r.lead), { onConflict: "dedup_key", ignoreDuplicates: true }).select("id, dedup_key");
    if (error) { console.error("lead insert failed", error.message); stopReason = "some leads could not be saved"; continue; }
    const idByKey = new Map((inserted ?? []).map((r) => [r.dedup_key as string, r.id as string]));
    const sources = [], facts = [], scores = [];
    for (const r of rows) {
      const id = idByKey.get(r.c.dedup_key);
      if (!id) continue;
      newIds.push(id);
      sources.push({ lead_id: id, provider: "google_places", external_id: r.c.google_place_id, url: r.c.source_url, raw: r.c.raw });
      const verified: [string, unknown][] = [
        ["business_name", r.c.business_name], ["address", [r.c.address_line, r.c.city, r.c.state, r.c.zip].filter(Boolean).join(", ")],
        ["phone", r.c.phone], ["website", r.c.website], ["rating", r.c.rating], ["review_count", r.c.review_count], ["business_status", r.c.business_status],
      ];
      for (const [field, value] of verified) {
        if (value != null && value !== "") facts.push({ lead_id: id, field, value, kind: "verified", source: "google_places", confidence: 0.9 });
      }
      if (industry) facts.push({ lead_id: id, field: "industry", value: industry.label, kind: "estimated", source: "search_category", confidence: 0.7 });
      scores.push({ lead_id: id, score: r.rules.score, band: band(r.rules.score), rules_score: r.rules.score, ai_adjustment: 0, factors: r.rules.factors, created_by: userId });
    }
    await Promise.all([
      sources.length ? db.from("lf_lead_sources").insert(sources) : null,
      facts.length ? db.from("lf_lead_facts").insert(facts) : null,
      scores.length ? db.from("lf_scores").insert(scores) : null,
    ]);
  }

  const found = matched.length;
  const status = stopReason && found < count ? "partial" : "completed";
  const message = found < count
    ? `Found ${found} of ${count} requested${stopReason ? ` (${stopReason})` : ": Google Places had no more matching businesses for these locations"}.`
    : `Found ${found} businesses.`;
  await db.from("lf_searches").update({
    found_count: found, new_count: newIds.length, duplicate_count: duplicates, api_calls: apiCalls,
    status, message, finished_at: new Date().toISOString(),
  }).eq("id", search.id);
  await audit(db, userId, "search.run", "lf_searches", search.id, { requested: count, found, new: newIds.length, api_calls: apiCalls });

  return json(req, {
    search_id: search.id,
    requested: count,
    found,
    new: newIds.length,
    duplicates,
    api_calls: apiCalls,
    locations_searched: locations.length,
    status,
    message,
    lead_ids: newIds,
  });
}));
