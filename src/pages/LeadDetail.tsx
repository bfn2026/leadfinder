import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Sparkles, Trash2, ExternalLink, Pencil, CalendarPlus, Check, MessageSquarePlus, Send, ShieldCheck } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { Activity, Fact, FollowUp, Lead, LeadStatus, Note, Outreach, ScoreRow } from "@/lib/types";
import { BANDS, INDUSTRIES, OUTREACH_KINDS, SOURCE_LABELS, STATUSES, FUNDING_CATEGORIES } from "@/lib/constants";
import { useAuth } from "@/auth/AuthProvider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBox, FullPageSpinner, Input, Label, Modal, Select, Textarea } from "@/components/ui";
import { KindBadge, StatusBadge } from "@/components/badges";
import { fmtDate, humanize, relative } from "@/lib/format";
import { toE164, websiteDomain, emailIsValid } from "@shared/normalize.ts";

function useLeadData(id: string) {
  return useQuery({
    queryKey: ["lead", id],
    queryFn: async () => {
      const [lead, facts, scores, notes, followUps, activities, outreach, sources] = await Promise.all([
        supabase.from("lf_leads").select("*").eq("id", id).maybeSingle(),
        supabase.from("lf_lead_facts").select("*").eq("lead_id", id).order("observed_at", { ascending: false }),
        supabase.from("lf_scores").select("*").eq("lead_id", id).order("created_at", { ascending: false }).limit(1),
        supabase.from("lf_notes").select("*").eq("lead_id", id).order("created_at", { ascending: false }),
        supabase.from("lf_follow_ups").select("*").eq("lead_id", id).order("due_at"),
        supabase.from("lf_activities").select("*").eq("lead_id", id).order("created_at", { ascending: false }).limit(50),
        supabase.from("lf_outreach").select("*").eq("lead_id", id).order("created_at", { ascending: false }),
        supabase.from("lf_lead_sources").select("provider, external_id, url, fetched_at").eq("lead_id", id),
      ]);
      const err = [lead, facts, scores, notes, followUps, activities, outreach, sources].find((r) => r.error)?.error;
      if (err) throw new Error(err.message);
      return {
        lead: lead.data as Lead | null, facts: facts.data as Fact[], score: (scores.data?.[0] ?? null) as ScoreRow | null,
        notes: notes.data as Note[], followUps: followUps.data as FollowUp[], activities: activities.data as Activity[],
        outreach: outreach.data as Outreach[], sources: sources.data as { provider: string; external_id: string; url: string | null; fetched_at: string }[],
      };
    },
  });
}

function Field({ label, value, kind, source }: { label: string; value: ReactNode; kind: "verified" | "estimated" | "ai" | "unknown" | "team"; source?: string }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-3 border-b border-slate-100 py-2.5 text-sm last:border-0 sm:grid-cols-[160px_1fr_auto]">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-slate-900">{value ?? <span className="text-slate-400">Not available</span>}</dd>
      <dd className="col-start-2 flex items-center gap-1.5 sm:col-start-3">
        {value != null && (kind === "team" ? <Badge className="bg-slate-50 text-slate-600 ring-slate-200">Entered by team</Badge> : <KindBadge kind={kind} />)}
        {value != null && source && <span className="text-[11px] text-slate-400">{SOURCE_LABELS[source] ?? source}</span>}
      </dd>
    </div>
  );
}

export default function LeadDetail() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { canWrite } = useAuth();
  const q = useLeadData(id);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [note, setNote] = useState("");
  const [fu, setFu] = useState({ date: "", channel: "", note: "" });
  const [draftKind, setDraftKind] = useState<string>("cold_email");
  const [draftNotes, setDraftNotes] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["lead", id] }); qc.invalidateQueries({ queryKey: ["leads"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); };

  const score = useMutation({ mutationFn: () => callFunction("leadfinder-score", { lead_ids: [id], ai: true }), onSuccess: refresh, onError: setErr });
  const draft = useMutation({
    mutationFn: () => callFunction("leadfinder-outreach", { action: "draft", lead_id: id, kind: draftKind, notes: draftNotes || undefined }),
    onSuccess: () => { setDraftNotes(""); refresh(); qc.invalidateQueries({ queryKey: ["outreach"] }); }, onError: setErr,
  });

  if (q.isLoading) return <FullPageSpinner />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const lead = d.lead;
  if (!lead) return <Card><EmptyState title="Lead not found" description="It may have been deleted." action={<Link to="/leadfinder/leads"><Button variant="secondary">Back to leads</Button></Link>} /></Card>;

  const factFor = (field: string) => d.facts.find((f) => f.field === field && f.kind !== "ai");
  const kindFor = (field: string, value: unknown): { kind: "verified" | "estimated" | "ai" | "unknown" | "team"; source?: string } => {
    const f = factFor(field);
    if (f) return { kind: f.kind, source: f.source };
    return value == null || value === "" ? { kind: "unknown" } : { kind: "team" };
  };
  const aiSummary = d.score?.ai_summary;

  async function setStatus(status: LeadStatus) {
    const { error } = await supabase.from("lf_leads").update({ status }).eq("id", id);
    if (error) setErr(new Error(error.message)); else refresh();
  }
  async function addNote(e: FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    const { error } = await supabase.from("lf_notes").insert({ lead_id: id, body: note.trim() });
    if (error) setErr(new Error(error.message)); else { setNote(""); refresh(); }
  }
  async function addFollowUp(e: FormEvent) {
    e.preventDefault();
    if (!fu.date) return;
    const { error } = await supabase.from("lf_follow_ups").insert({ lead_id: id, due_at: new Date(fu.date).toISOString(), channel: fu.channel || null, note: fu.note || null });
    if (error) return setErr(new Error(error.message));
    await supabase.from("lf_activities").insert({ lead_id: id, type: "follow_up_scheduled", summary: `Follow-up scheduled for ${fmtDate(new Date(fu.date).toISOString(), true)}` });
    if (["new", "qualified", "contacted"].includes(lead!.status)) await supabase.from("lf_leads").update({ status: "follow_up" }).eq("id", id);
    setFu({ date: "", channel: "", note: "" }); refresh();
  }
  async function completeFollowUp(f: FollowUp) {
    await supabase.from("lf_follow_ups").update({ done_at: new Date().toISOString() }).eq("id", f.id);
    await supabase.from("lf_activities").insert({ lead_id: id, type: "follow_up_done", summary: `Follow-up completed${f.note ? `: ${f.note}` : ""}` });
    refresh();
  }
  async function remove() {
    const { error } = await supabase.from("lf_leads").delete().eq("id", id);
    if (error) return setErr(new Error(error.message));
    qc.invalidateQueries({ queryKey: ["leads"] }); qc.invalidateQueries({ queryKey: ["dashboard"] });
    nav("/leadfinder/leads", { replace: true });
  }

  const ind = INDUSTRIES.find((i) => i.key === lead.industry);
  const socials = Object.entries(lead.social_links ?? {});

  return (
    <>
      <Link to="/leadfinder/leads" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-ink"><ArrowLeft className="h-4 w-4" />Leads</Link>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight text-ink sm:text-2xl">{lead.business_name}</h1>
          <p className="mt-1 text-sm text-slate-500">{ind?.label ?? lead.business_type ?? "Industry unknown"} · {[lead.city, lead.state].filter(Boolean).join(", ") || "Location unknown"} · discovered {fmtDate(lead.discovered_at)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2"><StatusBadge status={lead.status} />
            <Badge className="bg-slate-50 text-slate-600 ring-slate-200">{lead.verification_status === "verified" ? "Verified" : lead.verification_status === "partial" ? "Partly verified" : "Unverified"}</Badge>
          </div>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Select value={lead.status} onChange={(e) => setStatus(e.target.value as LeadStatus)} className="w-auto" aria-label="Lead status">
              {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
            <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit</Button>
            <Button variant="ghost" onClick={() => setDeleting(true)} className="text-rose-700" aria-label="Delete lead"><Trash2 className="h-4 w-4" /></Button>
          </div>
        )}
      </div>
      {err != null && <div className="mb-4"><ErrorBox error={err} /></div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Lead score" description="Rules score from stored data, plus a bounded AI adjustment"
              action={canWrite && <Button size="sm" variant="secondary" onClick={() => score.mutate()} loading={score.isPending}><Sparkles className="h-4 w-4" />{d.score?.model ? "Re-score" : "Score with AI"}</Button>} />
            <div className="p-5">
              {!d.score ? <p className="text-sm text-slate-500">Not scored yet.</p> : (
                <>
                  <div className="flex flex-wrap items-end gap-4">
                    <div className="text-4xl font-semibold tabular-nums" style={{ color: BANDS[d.score.band].color }}>{d.score.score}</div>
                    <div className="pb-1">
                      <div className="text-sm font-semibold">{BANDS[d.score.band].label}</div>
                      <div className="text-xs text-slate-500">Rules {d.score.rules_score}{d.score.ai_adjustment ? ` · AI ${d.score.ai_adjustment > 0 ? "+" : ""}${d.score.ai_adjustment}` : ""} · {relative(d.score.created_at)}</div>
                    </div>
                    <div className="pb-1 text-sm text-slate-600">Funding potential: <strong>{lead.funding_potential ?? "—"}</strong></div>
                  </div>
                  <div className="mt-4 space-y-2">
                    {d.score.factors.map((f) => (
                      <div key={f.key} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[180px_1fr_auto_auto]">
                        <span className="text-slate-700">{f.label}</span>
                        <span className="order-3 col-span-2 h-1.5 overflow-hidden rounded-full bg-slate-100 sm:order-none sm:col-span-1"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${(f.points / f.max) * 100}%` }} /></span>
                        <span className="tabular-nums text-slate-600">{f.points}/{f.max}</span>
                        <span className="hidden sm:block"><KindBadge kind={f.basis} /></span>
                        <span className="col-span-2 text-xs text-slate-400 sm:col-span-4 sm:-mt-1 sm:pl-[192px]">{f.detail}</span>
                      </div>
                    ))}
                  </div>
                  {aiSummary && (
                    <div className="mt-4 rounded-lg border border-violet-100 bg-violet-50/60 p-4">
                      <div className="mb-1 flex items-center gap-2"><KindBadge kind="ai" /><span className="text-xs text-slate-500">Generated from the data above. Not a verified fact.</span></div>
                      <p className="text-sm text-slate-800">{aiSummary}</p>
                      {d.score.ai_signals?.likely_needs?.length ? <p className="mt-2 text-xs text-slate-600">Likely needs: {d.score.ai_signals.likely_needs.map((n) => FUNDING_CATEGORIES[n as keyof typeof FUNDING_CATEGORIES] ?? n).join(", ")}</p> : null}
                      {d.score.ai_signals?.concerns?.length ? <p className="mt-1 text-xs text-slate-600">Concerns: {d.score.ai_signals.concerns.join("; ")}</p> : null}
                    </div>
                  )}
                </>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Business profile" description="Each value shows whether it is verified, estimated or entered by your team" />
            <dl className="px-5 py-2">
              <Field label="Business name" value={lead.business_name} {...kindFor("business_name", lead.business_name)} />
              <Field label="Website" value={lead.website ? <a href={lead.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-brand-600 hover:underline">{lead.website_domain}<ExternalLink className="h-3 w-3" /></a> : null} {...kindFor("website", lead.website)} />
              <Field label="Industry" value={ind?.label ?? lead.business_type} {...kindFor("industry", ind?.label ?? lead.business_type)} />
              <Field label="Address" value={[lead.address_line, lead.city, lead.state, lead.zip].filter(Boolean).join(", ") || null} {...kindFor("address", lead.address_line ?? lead.city)} />
              <Field label="Business phone" value={lead.phone ? <a href={`tel:${lead.phone_e164 ?? lead.phone}`} className="text-brand-600 hover:underline">{lead.phone}</a> : null} {...kindFor("phone", lead.phone)} />
              <Field label="Business email" value={lead.email ? <a href={`mailto:${lead.email}`} className="text-brand-600 hover:underline">{lead.email}</a> : null} {...kindFor("email", lead.email)} />
              <Field label="Contact person" value={lead.contact_name ? `${lead.contact_name}${lead.contact_title ? `, ${lead.contact_title}` : ""}` : null} kind={lead.contact_name ? "team" : "unknown"} source={lead.contact_source ?? undefined} />
              <Field label="Social media" value={socials.length ? <span className="flex flex-wrap gap-2">{socials.map(([k, v]) => <a key={k} href={v} target="_blank" rel="noopener noreferrer nofollow" className="text-brand-600 hover:underline">{humanize(k)}</a>)}</span> : null} {...kindFor("social_links", socials.length ? 1 : null)} />
              <Field label="Google rating" value={lead.rating != null ? `${lead.rating} ★ from ${lead.review_count ?? 0} reviews` : null} {...kindFor("rating", lead.rating)} />
              <Field label="Business status" value={lead.business_status ? humanize(lead.business_status.toLowerCase()) : null} {...kindFor("business_status", lead.business_status)} />
              <Field label="Years in operation" value={lead.years_in_business} {...kindFor("years_in_business", lead.years_in_business)} />
              <Field label="Business size" value={lead.employee_estimate} kind={lead.employee_estimate ? "estimated" : "unknown"} source={factFor("employee_estimate")?.source} />
              <Field label="Revenue" value={lead.revenue_estimate} kind={lead.revenue_estimate ? "estimated" : "unknown"} source={factFor("revenue_estimate")?.source} />
              <Field label="Funding interest" value={lead.funding_categories?.length ? lead.funding_categories.map((c) => FUNDING_CATEGORIES[c as keyof typeof FUNDING_CATEGORIES] ?? c).join(", ") : null} kind="estimated" source="search criteria" />
            </dl>
            <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              Sources: {d.sources.map((s, i) => (
                <span key={s.provider + s.external_id}>{i > 0 && ", "}{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline">{SOURCE_LABELS[s.provider] ?? s.provider}</a> : SOURCE_LABELS[s.provider] ?? s.provider} ({fmtDate(s.fetched_at)})</span>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="AI outreach" description="Drafts go to the approval queue. Nothing is sent until a person approves it." />
            {canWrite && (
              <div className="grid gap-3 border-b border-slate-100 p-5 sm:grid-cols-[200px_1fr_auto] sm:items-end">
                <div><Label htmlFor="kind">Message type</Label>
                  <Select id="kind" value={draftKind} onChange={(e) => setDraftKind(e.target.value)}>{OUTREACH_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</Select></div>
                <div><Label htmlFor="dn" hint="optional">Notes for the AI</Label><Input id="dn" value={draftNotes} onChange={(e) => setDraftNotes(e.target.value)} placeholder="e.g. mention we spoke at the expo" maxLength={1000} /></div>
                <Button onClick={() => draft.mutate()} loading={draft.isPending}><Sparkles className="h-4 w-4" />Draft</Button>
              </div>
            )}
            {draftKind === "sms" && canWrite && (
              <p className="flex items-start gap-2 border-b border-slate-100 bg-amber-50 px-5 py-3 text-xs text-amber-900">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />SMS sends only to numbers with recorded consent.
                <button className="font-semibold underline" onClick={() => setConsentOpen(true)}>Record consent</button>
              </p>
            )}
            {d.outreach.length === 0 ? <EmptyState icon={<Send className="h-5 w-5" />} title="No messages yet" /> : (
              <ul className="divide-y divide-slate-100">
                {d.outreach.map((o) => (
                  <li key={o.id} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>{OUTREACH_KINDS.find((k) => k.value === o.kind)?.label} · {relative(o.created_at)}</span>
                      <Badge className="bg-slate-50 text-slate-600 ring-slate-200">{humanize(o.status)}</Badge>
                    </div>
                    {o.subject && <div className="mt-1 text-sm font-medium">{o.subject}</div>}
                    <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-slate-600">{o.body}</p>
                    {o.error && <p className="mt-1 text-xs text-rose-600">{o.error}</p>}
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-slate-100 px-5 py-3"><Link to="/leadfinder/outreach" className="text-sm font-medium text-brand-600 hover:underline">Open approval queue</Link></div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Follow-ups" />
            {canWrite && (
              <form onSubmit={addFollowUp} className="space-y-2 border-b border-slate-100 p-4">
                <div className="grid grid-cols-[1fr_110px] gap-2">
                  <Input type="datetime-local" value={fu.date} onChange={(e) => setFu({ ...fu, date: e.target.value })} required aria-label="Follow-up date" />
                  <Select value={fu.channel} onChange={(e) => setFu({ ...fu, channel: e.target.value })} aria-label="Channel"><option value="">Any</option><option value="call">Call</option><option value="email">Email</option><option value="sms">SMS</option><option value="linkedin">LinkedIn</option></Select>
                </div>
                <div className="flex gap-2"><Input value={fu.note} onChange={(e) => setFu({ ...fu, note: e.target.value })} placeholder="What to do" maxLength={2000} />
                  <Button type="submit" variant="secondary" aria-label="Schedule follow-up"><CalendarPlus className="h-4 w-4" /></Button></div>
              </form>
            )}
            {d.followUps.length === 0 ? <p className="px-4 py-5 text-sm text-slate-500">No follow-ups scheduled.</p> : (
              <ul className="divide-y divide-slate-100">
                {d.followUps.map((f) => (
                  <li key={f.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                    <div className="flex-1">
                      <div className={f.done_at ? "text-slate-400 line-through" : new Date(f.due_at) < new Date() ? "font-medium text-rose-700" : "font-medium"}>{fmtDate(f.due_at, true)}{f.channel ? ` · ${humanize(f.channel)}` : ""}</div>
                      {f.note && <div className="text-slate-600">{f.note}</div>}
                    </div>
                    {!f.done_at && canWrite && <Button size="sm" variant="ghost" onClick={() => completeFollowUp(f)} aria-label="Mark done"><Check className="h-4 w-4" /></Button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Notes" />
            {canWrite && (
              <form onSubmit={addNote} className="border-b border-slate-100 p-4">
                <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note…" maxLength={10000} aria-label="New note" />
                <div className="mt-2 flex justify-end"><Button size="sm" type="submit" disabled={!note.trim()}><MessageSquarePlus className="h-4 w-4" />Add note</Button></div>
              </form>
            )}
            {d.notes.length === 0 ? <p className="px-4 py-5 text-sm text-slate-500">No notes yet.</p> : (
              <ul className="divide-y divide-slate-100">{d.notes.map((n) => <li key={n.id} className="px-4 py-3 text-sm"><p className="whitespace-pre-line text-slate-800">{n.body}</p><p className="mt-1 text-xs text-slate-400">{fmtDate(n.created_at, true)}</p></li>)}</ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Activity" description="Communication and change history" />
            {d.activities.length === 0 ? <p className="px-4 py-5 text-sm text-slate-500">No activity yet.</p> : (
              <ol className="relative space-y-4 px-5 py-4 before:absolute before:bottom-4 before:left-[27px] before:top-4 before:w-px before:bg-slate-200">
                {d.activities.map((a) => (
                  <li key={a.id} className="relative pl-6 text-sm">
                    <span className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-brand-500 ring-4 ring-white" />
                    <p className="text-slate-800">{a.summary}</p>
                    <p className="text-xs text-slate-400">{fmtDate(a.created_at, true)}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      <EditLeadModal open={editing} onClose={() => setEditing(false)} lead={lead} onSaved={refresh} />
      <ConsentModal open={consentOpen} onClose={() => setConsentOpen(false)} lead={lead} onSaved={refresh} />
      <Modal open={deleting} onClose={() => setDeleting(false)} title="Delete this lead?"
        footer={<><Button variant="secondary" onClick={() => setDeleting(false)}>Cancel</Button><Button variant="danger" onClick={remove}>Delete permanently</Button></>}>
        <p className="text-sm text-slate-600">Removes {lead.business_name} with its notes, follow-ups and history. Opt-out records are kept.</p>
      </Modal>
    </>
  );
}

function EditLeadModal({ open, onClose, lead, onSaved }: { open: boolean; onClose: () => void; lead: Lead; onSaved: () => void }) {
  const [f, setF] = useState({
    business_name: lead.business_name, industry: lead.industry ?? "", phone: lead.phone ?? "", email: lead.email ?? "", website: lead.website ?? "",
    contact_name: lead.contact_name ?? "", contact_title: lead.contact_title ?? "", contact_source: lead.contact_source ?? "",
    employee_estimate: lead.employee_estimate ?? "", years_in_business: lead.years_in_business?.toString() ?? "", revenue_estimate: lead.revenue_estimate ?? "",
    facebook: lead.social_links?.facebook ?? "", instagram: lead.social_links?.instagram ?? "", linkedin: lead.social_links?.linkedin ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault(); setError(null);
    const email = f.email.trim().toLowerCase();
    if (email && !emailIsValid(email)) return setError("That email address doesn't look valid.");
    const phoneE164 = toE164(f.phone);
    if (f.phone.trim() && !phoneE164) return setError("Enter a 10-digit US phone number.");
    if (f.contact_name.trim() && !f.contact_source.trim()) return setError("Say where the contact name came from.");
    const years = f.years_in_business.trim() ? Number(f.years_in_business) : null;
    if (years != null && (!Number.isFinite(years) || years < 0 || years > 300)) return setError("Years in operation must be a number.");
    const social: Record<string, string> = {};
    for (const k of ["facebook", "instagram", "linkedin"] as const) {
      const v = f[k].trim();
      if (v) { if (!/^https:\/\//.test(v)) return setError(`${humanize(k)} link must start with https://`); social[k] = v; }
    }
    const domain = websiteDomain(f.website);
    setBusy(true);
    const { error } = await supabase.from("lf_leads").update({
      business_name: f.business_name.trim(), industry: f.industry || null, phone: f.phone.trim() || null, phone_e164: phoneE164,
      email: email || null, website: domain ? f.website.trim() : null, website_domain: domain,
      contact_name: f.contact_name.trim() || null, contact_title: f.contact_title.trim() || null, contact_source: f.contact_source.trim() || null,
      employee_estimate: f.employee_estimate.trim() || null, years_in_business: years, revenue_estimate: f.revenue_estimate.trim() || null,
      social_links: social,
    }).eq("id", lead.id);
    setBusy(false);
    if (error) return setError(error.message);
    onSaved(); onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Edit lead" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="edit-lead" loading={busy}>Save</Button></>}>
      <form id="edit-lead" onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><ErrorBox error={error} /></div>}
        <div className="sm:col-span-2"><Label htmlFor="e-bn">Business name</Label><Input id="e-bn" value={f.business_name} onChange={set("business_name")} required /></div>
        <div><Label htmlFor="e-ind">Industry</Label><Select id="e-ind" value={f.industry} onChange={set("industry")}><option value="">—</option>{INDUSTRIES.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</Select></div>
        <div><Label htmlFor="e-ph">Business phone</Label><Input id="e-ph" value={f.phone} onChange={set("phone")} /></div>
        <div><Label htmlFor="e-em">Business email</Label><Input id="e-em" type="email" value={f.email} onChange={set("email")} /></div>
        <div><Label htmlFor="e-web">Website</Label><Input id="e-web" value={f.website} onChange={set("website")} /></div>
        <div><Label htmlFor="e-cn">Contact name</Label><Input id="e-cn" value={f.contact_name} onChange={set("contact_name")} /></div>
        <div><Label htmlFor="e-ct">Contact title</Label><Input id="e-ct" value={f.contact_title} onChange={set("contact_title")} /></div>
        <div className="sm:col-span-2"><Label htmlFor="e-cs" hint="required with a name">Where the contact came from</Label><Input id="e-cs" value={f.contact_source} onChange={set("contact_source")} placeholder="e.g. company website About page" /></div>
        <div><Label htmlFor="e-emp" hint="estimate">Business size</Label><Input id="e-emp" value={f.employee_estimate} onChange={set("employee_estimate")} placeholder="e.g. 10–25 employees" /></div>
        <div><Label htmlFor="e-yrs">Years in operation</Label><Input id="e-yrs" value={f.years_in_business} onChange={set("years_in_business")} inputMode="decimal" /></div>
        <div className="sm:col-span-2"><Label htmlFor="e-rev" hint="estimate, only if reliable">Revenue</Label><Input id="e-rev" value={f.revenue_estimate} onChange={set("revenue_estimate")} placeholder="e.g. $500K–$1M (from bank statements)" /></div>
        <div><Label htmlFor="e-fb">Facebook</Label><Input id="e-fb" value={f.facebook} onChange={set("facebook")} placeholder="https://" /></div>
        <div><Label htmlFor="e-ig">Instagram</Label><Input id="e-ig" value={f.instagram} onChange={set("instagram")} placeholder="https://" /></div>
        <div className="sm:col-span-2"><Label htmlFor="e-li">LinkedIn</Label><Input id="e-li" value={f.linkedin} onChange={set("linkedin")} placeholder="https://" /></div>
      </form>
    </Modal>
  );
}

function ConsentModal({ open, onClose, lead, onSaved }: { open: boolean; onClose: () => void; lead: Lead; onSaved: () => void }) {
  const [method, setMethod] = useState("web_form");
  const [wording, setWording] = useState("By checking this box, I agree to receive marketing text messages from Business Funding Now at the number provided. Consent is not a condition of purchase. Msg & data rates may apply. Reply STOP to opt out.");
  const [evidence, setEvidence] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!lead.phone_e164) return setError("This lead has no valid phone number.");
    if (!evidence.trim()) return setError("Describe the evidence (form submission ID, date, recording link).");
    const { error } = await supabase.from("lf_consents").insert({ lead_id: lead.id, channel: "sms", value: lead.phone_e164, method, wording, evidence: { note: evidence.trim() } });
    if (error) return setError(error.message);
    await supabase.from("lf_activities").insert({ lead_id: lead.id, type: "consent", summary: `SMS consent recorded (${humanize(method)})` });
    onSaved(); onClose();
  }
  return (
    <Modal open={open} onClose={onClose} title="Record SMS consent" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="consent">Save consent</Button></>}>
      <form id="consent" onSubmit={save} className="space-y-3">
        <p className="text-sm text-slate-600">Only record consent the business owner actually gave for {lead.phone ?? "this number"}. Marketing texts need prior express written consent.</p>
        {error && <ErrorBox error={error} />}
        <div><Label htmlFor="c-m">How it was given</Label><Select id="c-m" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="web_form">Website form with checkbox</option><option value="text_in">They texted us first (keyword opt-in)</option><option value="signed_form">Signed form</option><option value="recorded_call">Recorded call</option></Select></div>
        <div><Label htmlFor="c-w">Consent wording shown</Label><Textarea id="c-w" rows={4} value={wording} onChange={(e) => setWording(e.target.value)} required /></div>
        <div><Label htmlFor="c-e">Evidence</Label><Input id="c-e" value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="e.g. GoHighLevel form submission 12/02/2026 3:14 PM" /></div>
      </form>
    </Modal>
  );
}
