// Industry catalog: how to search for each target industry and how well it fits business funding.
// fundingFit is a 0-1 weight used by the rules score. It is an internal estimate of how often
// businesses in the industry use working capital, equipment or credit products, not a fact about any business.

export type FundingCategory =
  | "working_capital"
  | "equipment_financing"
  | "business_loan"
  | "line_of_credit"
  | "sba_loan"
  | "revenue_based"
  | "invoice_financing"
  | "commercial_real_estate";

export const FUNDING_CATEGORIES: Record<FundingCategory, string> = {
  working_capital: "Working capital",
  equipment_financing: "Equipment financing",
  business_loan: "Business loan",
  line_of_credit: "Line of credit",
  sba_loan: "SBA loan",
  revenue_based: "Revenue-based financing",
  invoice_financing: "Invoice financing",
  commercial_real_estate: "Commercial real estate",
};

export interface Industry {
  key: string;
  label: string;
  /** Words people type that map to this industry. */
  aliases: string[];
  /** Google Places text-search phrase, e.g. "restaurants". */
  placesQuery: string;
  /** Optional Places (New) primary type to restrict results. */
  placesType?: string;
  fundingFit: number;
  typicalFunding: FundingCategory[];
}

export const INDUSTRIES: Industry[] = [
  { key: "restaurant", label: "Restaurants", aliases: ["restaurant", "restaurants", "cafe", "cafes", "diner", "food service", "pizzeria", "bakery"], placesQuery: "restaurants", placesType: "restaurant", fundingFit: 0.9, typicalFunding: ["working_capital", "equipment_financing", "revenue_based"] },
  { key: "trucking", label: "Trucking and transportation", aliases: ["trucking", "truckers", "freight", "logistics", "transportation", "hauling", "carrier", "carriers"], placesQuery: "trucking companies", fundingFit: 0.9, typicalFunding: ["equipment_financing", "invoice_financing", "working_capital"] },
  { key: "construction", label: "Construction and contractors", aliases: ["construction", "contractor", "contractors", "builders", "roofing", "roofers", "plumbing", "plumbers", "hvac", "electricians", "remodeling"], placesQuery: "construction companies", placesType: "general_contractor", fundingFit: 0.85, typicalFunding: ["equipment_financing", "working_capital", "line_of_credit"] },
  { key: "retail", label: "Retail stores", aliases: ["retail", "store", "stores", "shop", "shops", "boutique", "boutiques"], placesQuery: "retail stores", placesType: "store", fundingFit: 0.75, typicalFunding: ["working_capital", "line_of_credit", "revenue_based"] },
  { key: "ecommerce", label: "E-commerce", aliases: ["ecommerce", "e-commerce", "online store", "online retailer"], placesQuery: "ecommerce business", fundingFit: 0.7, typicalFunding: ["revenue_based", "working_capital", "line_of_credit"] },
  { key: "auto_repair", label: "Auto repair and dealers", aliases: ["auto repair", "mechanic", "mechanics", "auto shop", "car dealer", "car dealers", "body shop"], placesQuery: "auto repair shops", placesType: "car_repair", fundingFit: 0.8, typicalFunding: ["equipment_financing", "working_capital"] },
  { key: "medical", label: "Medical and dental practices", aliases: ["medical", "dental", "dentist", "dentists", "clinic", "clinics", "chiropractor", "physician", "med spa"], placesQuery: "medical practices", placesType: "doctor", fundingFit: 0.75, typicalFunding: ["equipment_financing", "sba_loan", "line_of_credit"] },
  { key: "salon", label: "Salons and spas", aliases: ["salon", "salons", "barber", "barbers", "spa", "spas", "nail salon"], placesQuery: "salons and spas", placesType: "beauty_salon", fundingFit: 0.7, typicalFunding: ["working_capital", "equipment_financing"] },
  { key: "fitness", label: "Gyms and fitness", aliases: ["gym", "gyms", "fitness", "fitness studio", "yoga studio", "crossfit"], placesQuery: "gyms", placesType: "gym", fundingFit: 0.7, typicalFunding: ["equipment_financing", "working_capital"] },
  { key: "landscaping", label: "Landscaping", aliases: ["landscaping", "landscapers", "lawn care", "tree service"], placesQuery: "landscaping companies", fundingFit: 0.75, typicalFunding: ["equipment_financing", "working_capital"] },
  { key: "manufacturing", label: "Manufacturing", aliases: ["manufacturing", "manufacturer", "manufacturers", "fabrication", "machine shop"], placesQuery: "manufacturers", fundingFit: 0.8, typicalFunding: ["equipment_financing", "invoice_financing", "sba_loan"] },
  { key: "hospitality", label: "Hotels and hospitality", aliases: ["hotel", "hotels", "motel", "motels", "hospitality", "inn"], placesQuery: "hotels", placesType: "lodging", fundingFit: 0.7, typicalFunding: ["commercial_real_estate", "working_capital", "sba_loan"] },
  { key: "cleaning", label: "Cleaning services", aliases: ["cleaning", "janitorial", "cleaners", "maid service"], placesQuery: "commercial cleaning services", fundingFit: 0.65, typicalFunding: ["working_capital", "equipment_financing"] },
  { key: "daycare", label: "Child care", aliases: ["daycare", "day care", "child care", "childcare", "preschool"], placesQuery: "daycare centers", fundingFit: 0.65, typicalFunding: ["working_capital", "sba_loan"] },
];

export function findIndustry(text: string | null | undefined): Industry | null {
  if (!text) return null;
  const t = ` ${text.toLowerCase()} `;
  // Prefer the longest alias that matches, so "auto repair" beats "repair".
  let best: { ind: Industry; len: number } | null = null;
  for (const ind of INDUSTRIES) {
    for (const a of [ind.key, ...ind.aliases]) {
      const re = new RegExp(`[^a-z]${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^a-z]`);
      if (re.test(t) && (!best || a.length > best.len)) best = { ind, len: a.length };
    }
  }
  return best?.ind ?? null;
}

export function industryByKey(key: string | null | undefined): Industry | null {
  return INDUSTRIES.find((i) => i.key === key) ?? null;
}
