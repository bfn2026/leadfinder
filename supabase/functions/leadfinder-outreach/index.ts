// POST /leadfinder-outreach
// { action: "draft", lead_id, kind, notes? }        AI drafts a message (status draft)
// { action: "approve", id, subject?, body? }        a manager approves the exact text
// { action: "reject", id }
// { action: "send", id }                            sends an approved email or SMS after compliance checks
// { action: "mark_sent", id }                       for LinkedIn or calls a person sent themselves
import { z } from "npm:zod@4.1.12";
import { handle, json, readJson, HttpError, requireEnv } from "../_shared/http.ts";
import { requireMember, rateLimit, audit } from "../_shared/auth.ts";
import { draftOutreach, AI_MODEL, type OutreachKind } from "../_shared/ai.ts";
import { isSuppressed, hasSmsConsent, emailFooter, unsubscribeToken, withinQuietHoursWindow, escapeHtml } from "../_shared/compliance.ts";
import { normalizeEmail, emailIsValid, toE164 } from "../_shared/normalize.ts";

const KIND_CHANNEL: Record<OutreachKind, "email" | "sms" | "linkedin"> = {
  cold_email: "email", follow_up_email: "email", funding_offer: "email", sms: "sms", linkedin: "linkedin",
};

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("draft"), lead_id: z.uuid(), kind: z.enum(["cold_email", "follow_up_email", "sms", "funding_offer", "linkedin"]), notes: z.string().max(1000).optional() }),
  z.object({ action: z.literal("approve"), id: z.uuid(), subject: z.string().max(200).nullable().optional(), body: z.string().min(1).max(5000).optional() }),
  z.object({ action: z.literal("reject"), id: z.uuid() }),
  z.object({ action: z.literal("send"), id: z.uuid() }),
  z.object({ action: z.literal("mark_sent"), id: z.uuid() }),
]);

function sender() {
  return {
    name: Deno.env.get("LEADFINDER_SENDER_NAME") ?? "The Business Funding Now team",
    company: Deno.env.get("LEADFINDER_COMPANY_NAME") ?? "Business Funding Now",
    bookingUrl: Deno.env.get("LEADFINDER_BOOKING_URL") ?? undefined,
    quizUrl: Deno.env.get("LEADFINDER_QUIZ_URL") ?? undefined,
  };
}

Deno.serve(handle(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "Use POST");
  const { db, userId } = await requireMember(req, "manager");
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Invalid request", parsed.error.issues);
  const b = parsed.data;

  if (b.action === "draft") {
    await rateLimit(db, `draft:${userId}`, 120, 3600);
    const { data: lead } = await db.from("lf_leads").select("*").eq("id", b.lead_id).maybeSingle();
    if (!lead) throw new HttpError(404, "Lead not found");
    const channel = KIND_CHANNEL[b.kind];
    const forModel = {
      business_name: lead.business_name, contact_name: lead.contact_name, industry: lead.industry, business_type: lead.business_type,
      city: lead.city, state: lead.state, website: lead.website, rating: lead.rating, review_count: lead.review_count,
      likely_funding_categories: lead.funding_categories,
    };
    const draft = await draftOutreach(b.kind, forModel, sender(), b.notes);
    const to = channel === "email" ? lead.email : channel === "sms" ? lead.phone_e164 : null;
    const { data: row, error } = await db.from("lf_outreach").insert({
      lead_id: lead.id, channel, kind: b.kind, to_address: to, subject: channel === "email" ? draft.subject : null,
      body: draft.body, status: "draft", model: AI_MODEL, created_by: userId,
    }).select("*").single();
    if (error) throw new HttpError(500, "Could not save draft", error.message);
    await audit(db, userId, "outreach.draft", "lf_outreach", row.id, { kind: b.kind });
    return json(req, { outreach: row });
  }

  const { data: msg } = await db.from("lf_outreach").select("*, lead:lf_leads(*)").eq("id", b.id).maybeSingle();
  if (!msg) throw new HttpError(404, "Message not found");

  if (b.action === "approve") {
    if (msg.status !== "draft") throw new HttpError(409, `Only drafts can be approved (this one is ${msg.status})`);
    const { data: row } = await db.from("lf_outreach").update({
      subject: b.subject !== undefined ? b.subject : msg.subject, body: b.body ?? msg.body,
      status: "approved", approved_by: userId, approved_at: new Date().toISOString(),
    }).eq("id", msg.id).select("*").single();
    await audit(db, userId, "outreach.approve", "lf_outreach", msg.id, {});
    return json(req, { outreach: row });
  }

  if (b.action === "reject") {
    await db.from("lf_outreach").update({ status: "rejected" }).eq("id", msg.id);
    await audit(db, userId, "outreach.reject", "lf_outreach", msg.id, {});
    return json(req, { ok: true });
  }

  if (msg.status !== "approved") throw new HttpError(409, "A person must approve this message before it is sent");
  const lead = msg.lead;

  if (b.action === "mark_sent") {
    if (msg.channel === "email" || msg.channel === "sms") throw new HttpError(400, "Email and SMS are sent from LeadFinder; use Send");
    await finishSend(db, userId, msg, lead, null);
    return json(req, { ok: true });
  }

  // action === "send"
  await rateLimit(db, `send:${userId}`, 200, 3600);
  const block = async (reason: string) => {
    await db.from("lf_outreach").update({ status: "blocked", error: reason }).eq("id", msg.id);
    await audit(db, userId, "outreach.blocked", "lf_outreach", msg.id, { reason });
    throw new HttpError(422, reason);
  };

  if (msg.channel === "email") {
    const to = msg.to_address ? normalizeEmail(msg.to_address) : lead.email ? normalizeEmail(lead.email) : null;
    if (!to || !emailIsValid(to)) await block("This lead has no valid email address");
    const suppressed = await isSuppressed(db, { email: to });
    if (suppressed) await block(suppressed);

    const secret = requireEnv("UNSUBSCRIBE_SIGNING_SECRET");
    const fnBase = `${requireEnv("SUPABASE_URL")}/functions/v1/leadfinder-unsubscribe`;
    const unsubUrl = `${fnBase}?t=${encodeURIComponent(await unsubscribeToken(secret, "email", to!))}`;
    const footer = emailFooter({ company: sender().company, address: requireEnv("LEADFINDER_SENDER_ADDRESS"), unsubscribeUrl: unsubUrl });
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">${escapeHtml(msg.body).replace(/\n/g, "<br/>")}${footer.html}</div>`;

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${requireEnv("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: requireEnv("LEADFINDER_SENDER_EMAIL"),
        to: [to],
        reply_to: Deno.env.get("LEADFINDER_REPLY_TO") ?? undefined,
        subject: msg.subject ?? "Funding options for your business",
        text: msg.body + footer.text,
        html,
        headers: { "List-Unsubscribe": `<${unsubUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      await db.from("lf_outreach").update({ status: "failed", error: out?.message ?? `Resend ${res.status}` }).eq("id", msg.id);
      throw new HttpError(502, `Email provider error: ${out?.message ?? res.status}`);
    }
    await finishSend(db, userId, msg, lead, out?.id ?? null);
    return json(req, { ok: true, provider_message_id: out?.id ?? null });
  }

  if (msg.channel === "sms") {
    const to = toE164(msg.to_address ?? lead.phone_e164);
    if (!to) await block("This lead has no valid US mobile number");
    const suppressed = await isSuppressed(db, { phone: to });
    if (suppressed) await block(suppressed);
    if (!(await hasSmsConsent(db, lead.id, to!))) {
      await block("No recorded SMS consent for this number. Cold marketing texts without prior express written consent are not sent.");
    }
    if (!withinQuietHoursWindow(lead.state)) await block("Outside 8 AM to 8 PM in the lead's time zone. Try again later.");
    if (!/stop/i.test(msg.body)) await block("SMS must tell the recipient how to opt out (for example 'Reply STOP to opt out')");

    const sid = requireEnv("TWILIO_ACCOUNT_SID");
    const form = new URLSearchParams({ To: to!, Body: msg.body, MessagingServiceSid: requireEnv("TWILIO_MESSAGING_SERVICE_SID") });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${sid}:${requireEnv("TWILIO_AUTH_TOKEN")}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      await db.from("lf_outreach").update({ status: "failed", error: out?.message ?? `Twilio ${res.status}` }).eq("id", msg.id);
      throw new HttpError(502, `SMS provider error: ${out?.message ?? res.status}`);
    }
    await finishSend(db, userId, msg, lead, out?.sid ?? null);
    return json(req, { ok: true, provider_message_id: out?.sid ?? null });
  }

  throw new HttpError(400, "LinkedIn messages are copied and sent by you; use Mark as sent");
}));

// deno-lint-ignore no-explicit-any
async function finishSend(db: any, userId: string, msg: any, lead: any, providerId: string | null) {
  const now = new Date().toISOString();
  await db.from("lf_outreach").update({ status: "sent", sent_at: now, provider_message_id: providerId, error: null }).eq("id", msg.id);
  const patch: Record<string, unknown> = { last_contacted_at: now };
  if (["new", "qualified"].includes(lead.status)) patch.status = "contacted";
  await db.from("lf_leads").update(patch).eq("id", lead.id);
  await db.from("lf_activities").insert({
    lead_id: lead.id, type: `outreach_${msg.channel}`, actor_id: userId,
    summary: `${msg.channel === "email" ? "Email" : msg.channel === "sms" ? "Text" : msg.channel === "linkedin" ? "LinkedIn message" : "Call"} sent${msg.subject ? `: ${msg.subject}` : ""}`,
    meta: { outreach_id: msg.id, provider_message_id: providerId },
  });
  await audit(db, userId, "outreach.send", "lf_outreach", msg.id, { channel: msg.channel });
}
