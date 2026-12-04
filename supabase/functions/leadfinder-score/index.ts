// POST /leadfinder-score  { lead_ids: string[], ai?: boolean }
// Recomputes the rules score from stored data and, when ai is true, adds Claude's bounded assessment.
import { z } from "npm:zod@4.1.12";
import { handle, json, readJson, HttpError } from "../_shared/http.ts";
import { requireMember, rateLimit, audit } from "../_shared/auth.ts";
import { rulesScore, combine, band, fundingPotential } from "../_shared/scoring.ts";
import { assessLead, AI_MODEL } from "../_shared/ai.ts";

const Body = z.object({ lead_ids: z.array(z.uuid()).min(1).max(25), ai: z.boolean().default(true) });

Deno.serve(handle(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "Use POST");
  const { db, userId } = await requireMember(req, "manager");
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Invalid request", parsed.error.issues);
  const { lead_ids, ai } = parsed.data;
  if (ai) await rateLimit(db, `score-ai:${userId}`, 200, 3600);

  const { data: leads, error } = await db.from("lf_leads").select("*").in("id", lead_ids);
  if (error) throw new HttpError(500, "Could not load leads", error.message);

  const results = [];
  for (const lead of leads ?? []) {
    const [{ count: sourceCount }, { data: signalFacts }] = await Promise.all([
      db.from("lf_lead_sources").select("id", { count: "exact", head: true }).eq("lead_id", lead.id),
      db.from("lf_lead_facts").select("value").eq("lead_id", lead.id).eq("field", "signal").neq("kind", "ai"),
    ]);
    const signals = (signalFacts ?? []).map((f) => String(f.value));
    const rules = rulesScore({
      industry: lead.industry, business_status: lead.business_status, review_count: lead.review_count, rating: lead.rating,
      years_in_business: lead.years_in_business, phone_e164: lead.phone_e164, website_domain: lead.website_domain, email: lead.email,
      contact_name: lead.contact_name, city: lead.city, state: lead.state, verification_status: lead.verification_status,
      source_count: sourceCount ?? 1, funding_categories: lead.funding_categories ?? [], signals,
    });

    let assessment = null;
    if (ai) {
      const forModel = {
        business_name: lead.business_name, industry: lead.industry, business_type: lead.business_type, categories: lead.categories,
        city: lead.city, state: lead.state, website: lead.website, has_phone: !!lead.phone_e164, has_email: !!lead.email,
        rating: lead.rating, review_count: lead.review_count, business_status: lead.business_status,
        years_in_business: lead.years_in_business, employee_estimate: lead.employee_estimate,
        requested_funding_categories: lead.funding_categories, recorded_signals: signals,
      };
      assessment = await assessLead(forModel, rules);
    }
    const final = combine(rules.score, assessment?.adjustment ?? 0);

    await db.from("lf_scores").insert({
      lead_id: lead.id, score: final, band: band(final), rules_score: rules.score, ai_adjustment: assessment?.adjustment ?? 0,
      factors: rules.factors, ai_summary: assessment?.summary ?? null,
      ai_signals: assessment ? { likely_needs: assessment.likely_needs, concerns: assessment.concerns } : null,
      model: assessment ? AI_MODEL : null, created_by: userId,
    });
    await db.from("lf_leads").update({ score: final, score_band: band(final), funding_potential: fundingPotential(final) }).eq("id", lead.id);
    if (assessment) {
      await db.from("lf_lead_facts").upsert([
        { lead_id: lead.id, field: "ai_summary", value: assessment.summary, kind: "ai", source: AI_MODEL, observed_at: new Date().toISOString() },
        { lead_id: lead.id, field: "likely_funding_needs", value: assessment.likely_needs, kind: "ai", source: AI_MODEL, observed_at: new Date().toISOString() },
      ], { onConflict: "lead_id,field,source" });
    }
    results.push({ lead_id: lead.id, score: final, band: band(final), rules_score: rules.score, ai_adjustment: assessment?.adjustment ?? 0, ai_used: !!assessment });
  }

  await audit(db, userId, "lead.score", "lf_leads", null, { count: results.length, ai });
  return json(req, { results });
}));
