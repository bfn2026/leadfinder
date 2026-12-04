import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { INDUSTRIES, US_STATES } from "@/lib/constants";
import { normalizeName, toE164, websiteDomain, dedupKey, emailIsValid } from "@shared/normalize.ts";
import { Button, ErrorBox, Input, Label, Modal, Select } from "./ui";

export function AddLeadModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({ business_name: "", industry: "", phone: "", email: "", website: "", address_line: "", city: "", state: "", zip: "", contact_name: "", contact_source: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const name = f.business_name.trim();
    if (!name) return setError("Business name is required.");
    const email = f.email.trim().toLowerCase();
    if (email && !emailIsValid(email)) return setError("That email address doesn't look valid.");
    if (f.contact_name.trim() && !f.contact_source.trim()) return setError("Say where the contact name came from (for example: their website, a business card, a public filing).");
    const phoneE164 = toE164(f.phone);
    if (f.phone.trim() && !phoneE164) return setError("Enter a 10-digit US phone number.");
    const domain = websiteDomain(f.website);
    const key = dedupKey({ name, phoneE164, domain, zip: f.zip || null, city: f.city || null, state: f.state || null });

    setBusy(true);
    const { data: dupes } = await supabase.from("lf_leads").select("id, business_name")
      .or([`dedup_key.eq."${key.replace(/"/g, "")}"`, phoneE164 ? `phone_e164.eq."${phoneE164}"` : null, domain ? `website_domain.eq."${domain}"` : null].filter(Boolean).join(","))
      .limit(1);
    if (dupes?.length) {
      setBusy(false);
      return setError(`This looks like a duplicate of “${dupes[0].business_name}”, which is already in your leads.`);
    }
    const { data, error } = await supabase.from("lf_leads").insert({
      business_name: name, normalized_name: normalizeName(name), industry: f.industry || null,
      phone: f.phone.trim() || null, phone_e164: phoneE164, email: email || null,
      website: domain ? f.website.trim() : null, website_domain: domain,
      address_line: f.address_line.trim() || null, city: f.city.trim() || null, state: f.state || null, zip: f.zip.trim() || null,
      contact_name: f.contact_name.trim() || null, contact_source: f.contact_source.trim() || null,
      primary_source: "manual", dedup_key: key, verification_status: "unverified",
    }).select("id").single();
    setBusy(false);
    if (error) return setError(error.code === "23505" ? "A lead with the same phone, website or name and ZIP already exists." : error.message);
    await supabase.from("lf_lead_sources").insert({ lead_id: data.id, provider: "manual", external_id: data.id });
    qc.invalidateQueries({ queryKey: ["leads"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    onClose();
    nav(`/leadfinder/leads/${data.id}`);
  }

  return (
    <Modal open={open} onClose={onClose} title="Add a lead"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="add-lead" loading={busy}>Save lead</Button></>}>
      <form id="add-lead" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><ErrorBox error={error} /></div>}
        <div className="sm:col-span-2"><Label htmlFor="bn">Business name *</Label><Input id="bn" value={f.business_name} onChange={set("business_name")} required maxLength={300} /></div>
        <div><Label htmlFor="ind">Industry</Label><Select id="ind" value={f.industry} onChange={set("industry")}><option value="">—</option>{INDUSTRIES.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</Select></div>
        <div><Label htmlFor="ph">Business phone</Label><Input id="ph" value={f.phone} onChange={set("phone")} inputMode="tel" /></div>
        <div><Label htmlFor="em">Business email</Label><Input id="em" type="email" value={f.email} onChange={set("email")} /></div>
        <div><Label htmlFor="web">Website</Label><Input id="web" value={f.website} onChange={set("website")} placeholder="example.com" /></div>
        <div className="sm:col-span-2"><Label htmlFor="addr">Street address</Label><Input id="addr" value={f.address_line} onChange={set("address_line")} /></div>
        <div><Label htmlFor="ci">City</Label><Input id="ci" value={f.city} onChange={set("city")} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="st">State</Label><Select id="st" value={f.state} onChange={set("state")}><option value="">—</option>{US_STATES.map((s) => <option key={s.abbr} value={s.abbr}>{s.abbr}</option>)}</Select></div>
          <div><Label htmlFor="zp">ZIP</Label><Input id="zp" value={f.zip} onChange={set("zip")} maxLength={10} /></div>
        </div>
        <div><Label htmlFor="cn">Contact name</Label><Input id="cn" value={f.contact_name} onChange={set("contact_name")} /></div>
        <div><Label htmlFor="cs" hint="required with a name">Where it came from</Label><Input id="cs" value={f.contact_source} onChange={set("contact_source")} placeholder="e.g. company website" /></div>
      </form>
    </Modal>
  );
}
