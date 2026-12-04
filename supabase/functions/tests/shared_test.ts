import { assertEquals, assert } from "jsr:@std/assert@1.0.13";
import { normalizeName, toE164, websiteDomain, dedupKey, emailIsValid } from "../_shared/normalize.ts";
import { parseQuery } from "../_shared/query.ts";
import { rulesScore, band, combine } from "../_shared/scoring.ts";
import { unsubscribeToken, verifyUnsubscribeToken, withinQuietHoursWindow, STOP_WORDS } from "../_shared/compliance.ts";
import { toCandidate } from "../_shared/places.ts";
import { cleanPlaceName, findState } from "../_shared/geo.ts";
import { findIndustry } from "../_shared/industries.ts";

Deno.test("normalizeName strips legal suffixes and punctuation", () => {
  assertEquals(normalizeName("Joe's Diner, LLC"), "joes diner");
  assertEquals(normalizeName("The Smith & Sons Trucking Inc."), "smith and sons trucking");
});

Deno.test("toE164 handles US formats and rejects junk", () => {
  assertEquals(toE164("(813) 455-0142"), "+18134550142");
  assertEquals(toE164("+1 813-455-0142"), "+18134550142");
  assertEquals(toE164("123"), null);
  assertEquals(toE164("(013) 455-0142"), null);
});

Deno.test("websiteDomain ignores social pages", () => {
  assertEquals(websiteDomain("https://www.joesdiner.com/menu"), "joesdiner.com");
  assertEquals(websiteDomain("https://facebook.com/joesdiner"), null);
  assertEquals(websiteDomain(null), null);
});

Deno.test("dedupKey prefers phone, then domain, then name+zip", () => {
  assertEquals(dedupKey({ name: "A", phoneE164: "+18134550142", domain: "a.com", zip: "33601" }), "phone:+18134550142");
  assertEquals(dedupKey({ name: "A", domain: "a.com", zip: "33601" }), "domain:a.com");
  assertEquals(dedupKey({ name: "A LLC", zip: "33601" }), "name:a|33601");
});

Deno.test("emailIsValid", () => {
  assert(emailIsValid("owner@joesdiner.com"));
  assert(!emailIsValid("not an email"));
});

Deno.test("parseQuery reads the example request", () => {
  const q = parseQuery("Find 500 restaurant businesses in Florida that may need working capital or equipment financing.");
  assertEquals(q.count, 500);
  assertEquals(q.industryKey, "restaurant");
  assertEquals(q.stateAbbr, "FL");
  assertEquals(q.city, null);
  assertEquals(q.fundingCategories, ["working_capital", "equipment_financing"]);
});

Deno.test("parseQuery reads city and state", () => {
  const q = parseQuery("50 trucking companies in Tampa, FL needing equipment loans");
  assertEquals(q.count, 50);
  assertEquals(q.industryKey, "trucking");
  assertEquals(q.city, "Tampa");
  assertEquals(q.stateAbbr, "FL");
  assert(q.fundingCategories.includes("equipment_financing"));
});

Deno.test("parseQuery keeps unknown industries as free text", () => {
  const q = parseQuery("Find 25 pet grooming businesses in Austin, Texas");
  assertEquals(q.industryKey, null);
  assertEquals(q.freeTextIndustry, "pet grooming");
  assertEquals(q.stateAbbr, "TX");
});

Deno.test("findIndustry prefers the longest alias", () => {
  assertEquals(findIndustry("auto repair shops")?.key, "auto_repair");
  assertEquals(findIndustry("roofers in Ohio")?.key, "construction");
});

Deno.test("geo helpers", () => {
  assertEquals(cleanPlaceName("Miami city, Florida"), "Miami");
  assertEquals(cleanPlaceName("Town 'n' Country CDP, Florida"), "Town 'n' Country");
  assertEquals(findState("West Virginia")?.abbr, "WV");
  assertEquals(findState("fl")?.abbr, "FL");
});

Deno.test("rulesScore is bounded, explainable and banded", () => {
  const base = {
    industry: "restaurant", business_status: "OPERATIONAL", review_count: 120, rating: 4.4, years_in_business: null,
    phone_e164: "+18134550142", website_domain: "joesdiner.com", email: null, contact_name: null, city: "Tampa", state: "FL",
    verification_status: "partial" as const, source_count: 1, funding_categories: ["working_capital"], signals: [],
  };
  const r = rulesScore(base);
  assertEquals(r.factors.length, 6);
  assertEquals(r.score, r.factors.reduce((s, f) => s + f.points, 0));
  assert(r.score >= 60 && r.score < 80, `expected warm, got ${r.score}`);
  const strong = rulesScore({ ...base, email: "o@joesdiner.com", contact_name: "Joe", years_in_business: 6, verification_status: "verified", source_count: 2, signals: ["hiring", "prior_sba_loan"] });
  assertEquals(band(strong.score), "hot");
  const weak = rulesScore({ ...base, industry: null, business_status: "CLOSED_TEMPORARILY", review_count: 0, phone_e164: null, website_domain: null, funding_categories: [] });
  assertEquals(band(weak.score), "low");
});

Deno.test("combine clamps the AI adjustment", () => {
  assertEquals(combine(70, 40), 85);
  assertEquals(combine(10, -40), 0);
  assertEquals(combine(95, 10), 100);
});

Deno.test("unsubscribe tokens verify and reject tampering", async () => {
  const t = await unsubscribeToken("secret", "email", "owner@joesdiner.com");
  assertEquals(await verifyUnsubscribeToken("secret", t), { type: "email", value: "owner@joesdiner.com" });
  assertEquals(await verifyUnsubscribeToken("other", t), null);
  const [p, s] = t.split(".");
  assertEquals(await verifyUnsubscribeToken("secret", `${p}x.${s}`), null);
});

Deno.test("quiet hours", () => {
  // 2026-12-04 15:00 UTC = 10 AM Eastern, 7 AM Pacific
  const t = new Date("2026-12-04T15:00:00Z");
  assert(withinQuietHoursWindow("FL", t));
  assert(!withinQuietHoursWindow("CA", t));
  assert(!withinQuietHoursWindow(null, t));
  assert(!withinQuietHoursWindow("FL", new Date("2026-12-05T02:00:00Z"))); // 9 PM Eastern
});

Deno.test("STOP keywords", () => {
  assert(STOP_WORDS.test("STOP"));
  assert(STOP_WORDS.test(" unsubscribe please"));
  assert(!STOP_WORDS.test("don't stop believing"));
});

Deno.test("toCandidate maps a Places result without inventing fields", () => {
  const c = toCandidate({
    id: "ChIJ123", displayName: { text: "Joe's Diner" }, formattedAddress: "100 Main St, Tampa, FL 33602, USA",
    addressComponents: [
      { longText: "100", shortText: "100", types: ["street_number"] },
      { longText: "Main Street", shortText: "Main St", types: ["route"] },
      { longText: "Tampa", shortText: "Tampa", types: ["locality", "political"] },
      { longText: "Florida", shortText: "FL", types: ["administrative_area_level_1", "political"] },
      { longText: "33602", shortText: "33602", types: ["postal_code"] },
    ],
    nationalPhoneNumber: "(813) 455-0142", websiteUri: "https://joesdiner.com/", types: ["restaurant"],
    rating: 4.5, userRatingCount: 210, businessStatus: "OPERATIONAL", googleMapsUri: "https://maps.google.com/?cid=1",
  })!;
  assertEquals(c.address_line, "100 Main Street");
  assertEquals(c.city, "Tampa");
  assertEquals(c.state, "FL");
  assertEquals(c.zip, "33602");
  assertEquals(c.phone_e164, "+18134550142");
  assertEquals(c.website_domain, "joesdiner.com");
  assertEquals(c.dedup_key, "phone:+18134550142");
  assertEquals(toCandidate({ id: "x", displayName: { text: "Gone" }, businessStatus: "CLOSED_PERMANENTLY" }), null);
});
