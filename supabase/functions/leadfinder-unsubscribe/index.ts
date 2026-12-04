// Public endpoint (no login): email unsubscribe links and Twilio inbound STOP replies.
// GET  /leadfinder-unsubscribe?t=TOKEN       confirmation page
// POST /leadfinder-unsubscribe?t=TOKEN       one-click unsubscribe (RFC 8058) or the page's button
// POST /leadfinder-unsubscribe/sms           Twilio inbound message webhook
import { serviceClient } from "../_shared/auth.ts";
import { verifyUnsubscribeToken, STOP_WORDS, escapeHtml } from "../_shared/compliance.ts";
import { toE164 } from "../_shared/normalize.ts";

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f8fb;color:#0f172a;margin:0;display:grid;place-items:center;min-height:100vh}
main{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;max-width:420px;margin:16px}h1{font-size:20px;margin:0 0 12px}p{line-height:1.5;color:#334155}
button{background:#0f172a;color:#fff;border:0;border-radius:8px;padding:10px 16px;font-size:15px;cursor:pointer}</style></head><body><main>${body}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );

async function suppress(type: "email" | "phone", value: string, source: string) {
  const db = serviceClient();
  await db.from("lf_suppressions").upsert({ type, value, reason: "opt_out", source }, { onConflict: "type,value", ignoreDuplicates: true });
  await db.from("lf_audit_log").insert({ actor_id: null, action: "suppression.add", entity: "lf_suppressions", entity_id: null, meta: { type, source } });
  // Revoke SMS consent records for this number too.
  if (type === "phone") await db.from("lf_consents").update({ revoked_at: new Date().toISOString() }).eq("channel", "sms").eq("value", value).is("revoked_at", null);
}

async function twilioSignatureValid(req: Request, params: URLSearchParams, url: string): Promise<boolean> {
  const token = Deno.env.get("TWILIO_AUTH_TOKEN");
  const sig = req.headers.get("x-twilio-signature");
  if (!token || !sig) return false;
  const data = url + [...params.keys()].sort().map((k) => k + params.get(k)).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  const expected = btoa(String.fromCharCode(...mac));
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (url.pathname.endsWith("/sms") && req.method === "POST") {
    const params = new URLSearchParams(await req.text());
    // Twilio signs the public URL it called.
    const publicUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/leadfinder-unsubscribe/sms`;
    if (!(await twilioSignatureValid(req, params, publicUrl))) return new Response("Invalid signature", { status: 403 });
    const from = toE164(params.get("From"));
    if (from && STOP_WORDS.test(params.get("Body") ?? "")) await suppress("phone", from, "sms_stop");
    // Twilio's own STOP handling sends the carrier-required confirmation; reply with empty TwiML.
    return new Response("<Response/>", { headers: { "Content-Type": "text/xml" } });
  }

  const secret = Deno.env.get("UNSUBSCRIBE_SIGNING_SECRET");
  const token = url.searchParams.get("t") ?? "";
  const target = secret ? await verifyUnsubscribeToken(secret, token) : null;
  if (!target) return page("Link not valid", "<h1>This link is not valid</h1><p>Reply to the email with “unsubscribe” and we will remove you.</p>", 400);

  if (req.method === "POST") {
    await suppress(target.type, target.value, "email_link");
    return page("Unsubscribed", `<h1>You're unsubscribed</h1><p>${escapeHtml(target.value)} will not receive further emails from Business Funding Now.</p>`);
  }

  return page("Unsubscribe", `<h1>Unsubscribe</h1><p>Stop emails from Business Funding Now to <strong>${escapeHtml(target.value)}</strong>?</p>
<form method="post"><button type="submit">Unsubscribe</button></form>`);
});
