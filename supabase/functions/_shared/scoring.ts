// Explainable lead score. The rules score (0-100) comes only from stored data.
// An AI assessment may move it by at most +/-15 points; both parts are stored and shown separately.
import { industryByKey, type FundingCategory } from "./industries.ts";

export interface ScoreInput {
  industry: string | null;
  business_status: string | null;
  review_count: number | null;
  rating: number | null;
  years_in_business: number | null;
  phone_e164: string | null;
  website_domain: string | null;
  email: string | null;
  contact_name: string | null;
  city: string | null;
  state: string | null;
  verification_status: "unverified" | "partial" | "verified";
  source_count: number;
  funding_categories: string[];
  /** Funding-interest signals with a recorded source (e.g. "hiring", "new_location", "prior_sba_loan"). */
  signals: string[];
}

export interface ScoreFactor {
  key: string;
  label: string;
  points: number;
  max: number;
  basis: "verified" | "estimated" | "unknown";
  detail: string;
}

export interface RulesScore { score: number; factors: ScoreFactor[] }

export type Band = "hot" | "warm" | "potential" | "low";

export function band(score: number): Band {
  if (score >= 80) return "hot";
  if (score >= 60) return "warm";
  if (score >= 40) return "potential";
  return "low";
}

export const BAND_LABEL: Record<Band, string> = { hot: "Hot Lead", warm: "Warm Lead", potential: "Potential Lead", low: "Low Priority" };

const STRONG_SIGNALS = new Set(["prior_sba_loan", "prior_ppp_loan", "ucc_filing", "hiring", "new_location", "expansion", "equipment_purchase", "applied_on_site"]);

export function rulesScore(i: ScoreInput): RulesScore {
  const factors: ScoreFactor[] = [];
  const ind = industryByKey(i.industry);

  // 1. Industry funding fit (25)
  const fit = ind?.fundingFit ?? 0.5;
  factors.push({
    key: "industry", label: "Industry funding fit", max: 25, points: Math.round(25 * fit),
    basis: ind ? "estimated" : "unknown",
    detail: ind ? `${ind.label}: typical demand for ${ind.typicalFunding.slice(0, 2).join(" and ").replace(/_/g, " ")}` : "Industry not identified",
  });

  // 2. Business activity (20): operating status and review volume as a proxy for customer traffic
  let activity = 0;
  const details: string[] = [];
  if (i.business_status === "OPERATIONAL") { activity += 5; details.push("open"); }
  else if (i.business_status) details.push(i.business_status.toLowerCase().replace(/_/g, " "));
  const rc = i.review_count ?? 0;
  activity += rc >= 200 ? 15 : rc >= 50 ? 12 : rc >= 10 ? 8 : rc >= 1 ? 4 : 0;
  if (i.review_count != null) details.push(`${i.review_count} reviews`);
  factors.push({ key: "activity", label: "Business activity", max: 20, points: activity, basis: i.review_count != null || i.business_status ? "verified" : "unknown", detail: details.join(", ") || "No activity data" });

  // 3. Time in business (15): lenders generally want 6+ months, most products 1-2+ years
  const y = i.years_in_business;
  const agePts = y == null ? 6 : y < 0.5 ? 2 : y < 1 ? 7 : y < 2 ? 11 : y <= 10 ? 15 : 12;
  factors.push({ key: "age", label: "Time in business", max: 15, points: agePts, basis: y == null ? "unknown" : "verified", detail: y == null ? "Unknown; neutral points" : `${y} years` });

  // 4. Reachability (20)
  let reach = 0;
  const r: string[] = [];
  if (i.phone_e164) { reach += 8; r.push("phone"); }
  if (i.website_domain) { reach += 6; r.push("website"); }
  if (i.email) { reach += 4; r.push("email"); }
  if (i.contact_name) { reach += 2; r.push("contact name"); }
  factors.push({ key: "reachability", label: "Reachability", max: 20, points: reach, basis: "verified", detail: r.length ? r.join(", ") : "No contact channel" });

  // 5. Data reliability (10)
  let rel = i.verification_status === "verified" ? 6 : i.verification_status === "partial" ? 4 : 2;
  rel += Math.min(2, Math.max(0, i.source_count - 1) * 2);
  if (i.city && i.state) rel += 2;
  factors.push({ key: "reliability", label: "Data reliability", max: 10, points: Math.min(10, rel), basis: "verified", detail: `${i.source_count} source${i.source_count === 1 ? "" : "s"}, ${i.verification_status}` });

  // 6. Funding-interest signals (10)
  let sig = 0;
  const typical = new Set<FundingCategory>(ind?.typicalFunding ?? []);
  const matched = i.funding_categories.filter((c) => typical.has(c as FundingCategory));
  if (matched.length) sig += 3;
  const strong = i.signals.filter((s) => STRONG_SIGNALS.has(s));
  sig += Math.min(7, strong.length * 4 + (i.signals.length - strong.length) * 1);
  factors.push({
    key: "signals", label: "Funding interest signals", max: 10, points: Math.min(10, sig),
    basis: i.signals.length ? "verified" : matched.length ? "estimated" : "unknown",
    detail: [matched.length ? `fits ${matched.join(", ").replace(/_/g, " ")}` : null, i.signals.length ? `signals: ${i.signals.join(", ")}` : null].filter(Boolean).join("; ") || "No recorded signals",
  });

  const score = Math.max(0, Math.min(100, factors.reduce((s, f) => s + f.points, 0)));
  return { score, factors };
}

export function combine(rules: number, aiAdjustment: number): number {
  const adj = Math.max(-15, Math.min(15, Math.round(aiAdjustment)));
  return Math.max(0, Math.min(100, rules + adj));
}

export function fundingPotential(score: number): string {
  const b = band(score);
  return b === "hot" ? "High" : b === "warm" ? "Medium" : b === "potential" ? "Low to medium" : "Low";
}
