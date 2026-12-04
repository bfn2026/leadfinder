import { describe, it, expect } from "vitest";
import { toCsv } from "./exportLeads";
import type { Lead } from "./types";

const lead = (over: Partial<Lead>): Lead => ({
  id: "1", business_name: "Joe's Diner", industry: "restaurant", business_type: null, categories: [], address_line: "100 Main St",
  city: "Tampa", state: "FL", zip: "33602", phone: "(813) 455-0142", phone_e164: "+18134550142", email: null, website: null,
  website_domain: null, contact_name: null, contact_title: null, contact_source: null, social_links: {}, employee_estimate: null,
  years_in_business: null, revenue_estimate: null, rating: 4.5, review_count: 210, business_status: "OPERATIONAL",
  funding_categories: [], funding_potential: "Medium", score: 67, score_band: "warm", status: "new", verification_status: "partial",
  primary_source: "google_places", google_place_id: "x", discovered_at: "2026-12-04T00:00:00Z", last_contacted_at: null,
  next_follow_up_at: null, converted_at: null, updated_at: "2026-12-04T00:00:00Z", ...over,
});

describe("toCsv", () => {
  it("quotes commas and quotes", () => {
    const csv = toCsv([lead({ business_name: 'Joe "The Best", LLC' })]);
    expect(csv.split("\r\n")[1].startsWith('"Joe ""The Best"", LLC"')).toBe(true);
  });
  it("neutralizes formula injection", () => {
    const csv = toCsv([lead({ business_name: "=HYPERLINK(\"http://x\")" })]);
    expect(csv.split("\r\n")[1].startsWith("\"'=HYPERLINK")).toBe(true);
  });
  it("labels status and band", () => {
    const row = toCsv([lead({})]).split("\r\n")[1];
    expect(row).toContain("Warm Lead");
    expect(row).toContain("New");
  });
});
