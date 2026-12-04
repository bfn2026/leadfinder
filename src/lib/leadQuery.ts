import { supabase } from "./supabase";
import type { Lead } from "./types";

export interface LeadFilters {
  q?: string; industry?: string; state?: string; city?: string; zip?: string; status?: string; band?: string;
  source?: string; verification?: string; has?: string; search?: string; sort?: string;
}

export const PAGE_SIZE = 25;

// PostgREST filter strings must not contain these characters from user input.
const clean = (s: string) => s.replace(/[%,()*"\\]/g, " ").trim();

export function buildLeadQuery(f: LeadFilters, opts: { count?: boolean } = {}) {
  let q = supabase.from("lf_leads").select("*", opts.count ? { count: "exact" } : undefined);
  if (f.q) {
    const t = clean(f.q);
    if (t) q = q.or(["business_name", "city", "website_domain", "phone", "email"].map((c) => `${c}.ilike."*${t}*"`).join(","));
  }
  if (f.industry) q = q.eq("industry", f.industry);
  if (f.state) q = q.eq("state", f.state);
  if (f.city) q = q.ilike("city", clean(f.city));
  if (f.zip) q = q.eq("zip", f.zip);
  if (f.status) q = q.eq("status", f.status);
  if (f.band) q = f.band === "unscored" ? q.is("score_band", null) : q.eq("score_band", f.band);
  if (f.source) q = q.eq("primary_source", f.source);
  if (f.verification) q = q.eq("verification_status", f.verification);
  if (f.search) q = q.eq("search_id", f.search);
  if (f.has === "email") q = q.not("email", "is", null);
  if (f.has === "phone") q = q.not("phone_e164", "is", null);
  if (f.has === "website") q = q.not("website_domain", "is", null);
  if (f.has === "followup") q = q.not("next_follow_up_at", "is", null);
  const [col, dir] = (f.sort ?? "score.desc").split(".");
  const allowed = ["score", "discovered_at", "business_name", "next_follow_up_at", "updated_at"];
  q = q.order(allowed.includes(col) ? col : "score", { ascending: dir === "asc", nullsFirst: false }).order("id");
  return q;
}

export async function fetchAllLeads(f: LeadFilters, max = 10000): Promise<Lead[]> {
  const out: Lead[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await buildLeadQuery(f).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data as Lead[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}
