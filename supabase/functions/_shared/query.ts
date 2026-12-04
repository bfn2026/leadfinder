// Turns a plain-language request into structured search parameters.
// Deterministic on purpose: the same sentence always produces the same search.
import { findIndustry, type FundingCategory } from "./industries.ts";
import { findState, US_STATES } from "./geo.ts";

export interface ParsedQuery {
  count: number | null;
  industryKey: string | null;
  freeTextIndustry: string | null;
  stateAbbr: string | null;
  city: string | null;
  zip: string | null;
  fundingCategories: FundingCategory[];
}

const FUNDING_PATTERNS: [RegExp, FundingCategory][] = [
  [/working capital|cash flow|cash advance|mca\b|merchant cash/i, "working_capital"],
  [/equipment/i, "equipment_financing"],
  [/line[s]? of credit|\bloc\b|credit line/i, "line_of_credit"],
  [/\bsba\b/i, "sba_loan"],
  [/revenue[- ]based/i, "revenue_based"],
  [/invoice|factoring|receivable/i, "invoice_financing"],
  [/real estate|\bcre\b|property loan/i, "commercial_real_estate"],
  [/business loan|term loan|\bloans?\b/i, "business_loan"],
];

export function parseQuery(text: string): ParsedQuery {
  const t = text.replace(/\s+/g, " ").trim();

  const countMatch = t.match(/\b(\d{1,4}(?:,\d{3})?)\s+(?=[a-z])/i);
  const count = countMatch ? Math.min(1000, Number(countMatch[1].replace(/,/g, ""))) : null;

  const zip = t.match(/\b(\d{5})(?:-\d{4})?\b(?!\s*(?:leads|businesses|companies))/)?.[1] ?? null;

  // "in Tampa, FL" / "in Tampa, Florida" / "in Florida"
  let city: string | null = null;
  let stateAbbr: string | null = null;
  const inMatch = t.match(/\b(?:in|near|around|from)\s+([A-Z][A-Za-z .'-]+?)(?:,\s*([A-Za-z .]+?))?(?=\s+(?:that|who|which|with|needing|looking|seeking|may|for)\b|[.?!]|$)/);
  if (inMatch) {
    const first = inMatch[1].trim();
    const second = inMatch[2]?.trim();
    if (second) {
      city = first;
      stateAbbr = findState(second)?.abbr ?? null;
    } else {
      const st = US_STATES.find((s) => s.name.toLowerCase() === first.toLowerCase() || s.abbr === first.toUpperCase());
      if (st) stateAbbr = st.abbr;
      else city = first;
    }
  }
  if (!stateAbbr) stateAbbr = findState(t)?.abbr ?? null;

  const industry = findIndustry(t);
  let freeTextIndustry: string | null = null;
  if (!industry) {
    const m = t.match(/\b\d+\s+([a-z][a-z &-]+?)\s+(?:businesses|companies|shops|owners|firms|stores)\b/i);
    freeTextIndustry = m?.[1]?.trim() ?? null;
  }

  const fundingCategories: FundingCategory[] = [];
  for (const [re, cat] of FUNDING_PATTERNS) {
    if (re.test(t) && !fundingCategories.includes(cat)) fundingCategories.push(cat);
  }
  // "loans" also matches inside "SBA loans"; keep business_loan only if it was said on its own.
  if (fundingCategories.includes("sba_loan") && fundingCategories.includes("business_loan") && !/business loan|term loan/i.test(t)) {
    fundingCategories.splice(fundingCategories.indexOf("business_loan"), 1);
  }

  return { count, industryKey: industry?.key ?? null, freeTextIndustry, stateAbbr, city, zip, fundingCategories };
}
