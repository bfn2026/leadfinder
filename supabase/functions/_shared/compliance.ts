// Outreach compliance: opt-outs, required email footer, signed unsubscribe links, SMS consent and quiet hours.
// These are product guardrails, not legal advice.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { normalizeEmail, toE164, websiteDomain } from "./normalize.ts";

const enc = new TextEncoder();

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64url(s: string): string {
  return btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s: string): string {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return new TextDecoder().decode(Uint8Array.from(atob(pad), (c) => c.charCodeAt(0)));
}

/** Token = base64url(type:value).signature. No expiry: an unsubscribe link must keep working. */
export async function unsubscribeToken(secret: string, type: "email" | "phone", value: string): Promise<string> {
  const payload = b64url(`${type}:${value}`);
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifyUnsubscribeToken(secret: string, token: string): Promise<{ type: "email" | "phone"; value: string } | null> {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = await hmac(secret, payload);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  const decoded = unb64url(payload);
  const idx = decoded.indexOf(":");
  const type = decoded.slice(0, idx);
  if (type !== "email" && type !== "phone") return null;
  return { type, value: decoded.slice(idx + 1) };
}

export async function isSuppressed(db: SupabaseClient, opts: { email?: string | null; phone?: string | null }): Promise<string | null> {
  const checks: { type: string; value: string }[] = [];
  if (opts.email) {
    const e = normalizeEmail(opts.email);
    checks.push({ type: "email", value: e });
    const d = websiteDomain(e.split("@")[1] ?? "");
    if (d) checks.push({ type: "domain", value: d });
  }
  const p = toE164(opts.phone ?? null);
  if (p) checks.push({ type: "phone", value: p });
  for (const c of checks) {
    const { data } = await db.from("lf_suppressions").select("reason").eq("type", c.type).eq("value", c.value).maybeSingle();
    if (data) return `${c.type} ${c.value} is on the opt-out list (${data.reason})`;
  }
  return null;
}

export async function hasSmsConsent(db: SupabaseClient, leadId: string, phoneE164: string): Promise<boolean> {
  const { data } = await db.from("lf_consents").select("id").eq("lead_id", leadId).eq("channel", "sms")
    .eq("value", phoneE164).is("revoked_at", null).limit(1);
  return (data?.length ?? 0) > 0;
}

export function emailFooter(opts: { company: string; address: string; unsubscribeUrl: string }): { text: string; html: string } {
  const text = `\n\n--\n${opts.company}\n${opts.address}\nYou received this because your business is publicly listed. To stop receiving emails from us: ${opts.unsubscribeUrl}`;
  const html = `<hr style="border:none;border-top:1px solid #ddd;margin:24px 0 12px"/><p style="font-size:12px;color:#666;line-height:1.5">${escapeHtml(opts.company)}<br/>${escapeHtml(opts.address)}<br/>You received this because your business is publicly listed. <a href="${opts.unsubscribeUrl}">Unsubscribe</a></p>`;
  return { text, html };
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Primary time zone per state; good enough for quiet-hours checks (multi-zone states use the most populous zone).
const STATE_TZ: Record<string, string> = {
  AL: "America/Chicago", AK: "America/Anchorage", AZ: "America/Phoenix", AR: "America/Chicago", CA: "America/Los_Angeles",
  CO: "America/Denver", CT: "America/New_York", DE: "America/New_York", DC: "America/New_York", FL: "America/New_York",
  GA: "America/New_York", HI: "Pacific/Honolulu", ID: "America/Boise", IL: "America/Chicago", IN: "America/Indiana/Indianapolis",
  IA: "America/Chicago", KS: "America/Chicago", KY: "America/New_York", LA: "America/Chicago", ME: "America/New_York",
  MD: "America/New_York", MA: "America/New_York", MI: "America/Detroit", MN: "America/Chicago", MS: "America/Chicago",
  MO: "America/Chicago", MT: "America/Denver", NE: "America/Chicago", NV: "America/Los_Angeles", NH: "America/New_York",
  NJ: "America/New_York", NM: "America/Denver", NY: "America/New_York", NC: "America/New_York", ND: "America/Chicago",
  OH: "America/New_York", OK: "America/Chicago", OR: "America/Los_Angeles", PA: "America/New_York", RI: "America/New_York",
  SC: "America/New_York", SD: "America/Chicago", TN: "America/Chicago", TX: "America/Chicago", UT: "America/Denver",
  VT: "America/New_York", VA: "America/New_York", WA: "America/Los_Angeles", WV: "America/New_York", WI: "America/Chicago",
  WY: "America/Denver",
};

/** True when local time at the lead is between 8 AM and 8 PM. Unknown state: only when it is 8 AM-8 PM in every mainland zone (8 AM Pacific through 8 PM Eastern). */
export function withinQuietHoursWindow(state: string | null, now = new Date()): boolean {
  const hourIn = (tz: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
  const tz = state ? STATE_TZ[state] : undefined;
  if (tz) {
    const h = hourIn(tz);
    return h >= 8 && h < 20;
  }
  const pacific = hourIn("America/Los_Angeles");
  const eastern = hourIn("America/New_York");
  return pacific >= 8 && eastern < 20;
}

export const STOP_WORDS = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|opt[\s-]?out)\b/i;
