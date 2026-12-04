// Claude calls for lead assessment and outreach drafting.
// The model sees only stored lead data and is told not to invent facts.
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { betaZodOutputFormat } from "npm:@anthropic-ai/sdk@1.17.0/helpers/beta/zod";
import { z } from "npm:zod@4.1.12";
import { HttpError, requireEnv } from "./http.ts";

export const AI_MODEL = Deno.env.get("LEADFINDER_AI_MODEL") ?? "claude-opus-5-5";

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  client ??= new Anthropic({ apiKey: requireEnv("ANTHROPIC_API_KEY"), maxRetries: 2, timeout: 60_000 });
  return client;
}

// Server-side fallback keeps a request alive if the primary model declines it.
const FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

const Assessment = z.object({
  adjustment: z.number().int().min(-15).max(15).describe("Points to add or remove from the rules score, -15 to 15"),
  summary: z.string().describe("2-3 sentences for a funding broker. Separate known facts from your inferences."),
  likely_needs: z.array(z.enum([
    "working_capital", "equipment_financing", "business_loan", "line_of_credit",
    "sba_loan", "revenue_based", "invoice_financing", "commercial_real_estate",
  ])).max(3),
  concerns: z.array(z.string()).max(3).describe("Data gaps or risks, e.g. very new business, closed, no website"),
});
export type Assessment = z.infer<typeof Assessment>;

const ASSESS_SYSTEM = `You help a small-business funding broker prioritize prospects.
You receive one business record and its rules-based score breakdown.
Rules:
- Use only the data provided. Never invent revenue, owner names, loan history or any other fact.
- Anything you infer is an assessment, so phrase it as "likely" or "may".
- The adjustment corrects the rules score only where the data clearly supports it (for example a business that looks permanently closed, or one with unusually strong activity for its industry). Use 0 when unsure.
- Be concise and practical.`;

export async function assessLead(lead: Record<string, unknown>, rules: { score: number; factors: unknown }): Promise<Assessment | null> {
  try {
    const res = await anthropic().beta.messages.parse({
      model: AI_MODEL,
      max_tokens: 2000,
      ...FALLBACK,
      output_config: { effort: "low", format: betaZodOutputFormat(Assessment) },
      system: ASSESS_SYSTEM,
      messages: [{ role: "user", content: JSON.stringify({ business: lead, rules_score: rules }) }],
    });
    if (res.stop_reason === "refusal") return null;
    return res.parsed_output ?? null;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.error("assessLead failed", err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : String(err));
    return null;
  }
}

export type OutreachKind = "cold_email" | "follow_up_email" | "sms" | "funding_offer" | "linkedin";

const Draft = z.object({
  subject: z.string().nullable().describe("Email subject; null for SMS and LinkedIn"),
  body: z.string(),
});

const KIND_GUIDE: Record<OutreachKind, string> = {
  cold_email: "A first cold email, 90-140 words. One clear, low-pressure call to action (a 10-minute call or the free funding options quiz).",
  follow_up_email: "A short follow-up email, 50-90 words, referencing that you reached out before. One call to action.",
  sms: "A text message under 300 characters. Identify the sender by name and company. End with 'Reply STOP to opt out.'",
  funding_offer: "An email outlining funding options that may fit this type of business, 120-180 words. Present options, not an offer of credit.",
  linkedin: "A LinkedIn connection note under 280 characters. Friendly, no hard sell.",
};

const DRAFT_SYSTEM = `You write outreach for Business Funding Now, a business funding brokerage that helps small businesses compare funding options from $5K to $5M+ (SBA loans, working capital, equipment financing, lines of credit, revenue-based financing).
Rules you must follow:
- Personalize only with facts given in the business record (name, industry, city, website, reviews). Never invent facts about the business or the recipient.
- Never promise approval, specific rates, amounts, speed of funding, or "guaranteed" anything. Say eligibility and terms vary by lender and program.
- Professional, warm, plain English. No ALL CAPS, no exclamation-heavy hype, no deceptive subject lines.
- Do not add a signature block, physical address or unsubscribe line; the system appends the legally required footer.
- If a contact name is given use it; otherwise greet the business ("Hi there" or the business name).`;

export async function draftOutreach(kind: OutreachKind, lead: Record<string, unknown>, sender: { name: string; company: string; bookingUrl?: string; quizUrl?: string }, extra?: string): Promise<{ subject: string | null; body: string }> {
  const res = await anthropic().beta.messages.parse({
    model: AI_MODEL,
    max_tokens: 2000,
    ...FALLBACK,
    output_config: { effort: "low", format: betaZodOutputFormat(Draft) },
    system: DRAFT_SYSTEM,
    messages: [{
      role: "user",
      content: JSON.stringify({ message_type: kind, instructions: KIND_GUIDE[kind], business: lead, sender, broker_notes: extra ?? null }),
    }],
  });
  if (res.stop_reason === "refusal" || !res.parsed_output) {
    throw new HttpError(502, "The AI could not draft this message. Try again or write it manually.");
  }
  return res.parsed_output;
}
