import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X, Send, Copy, CalendarClock, Mail, MessageSquare, Share2 } from "lucide-react";
import clsx from "clsx";
import { supabase } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { Outreach as OutreachRow } from "@/lib/types";
import { OUTREACH_KINDS } from "@/lib/constants";
import { useAuth } from "@/auth/AuthProvider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBox, Input, PageHeader, Skeleton, Textarea } from "@/components/ui";
import { fmtDate, humanize, relative } from "@/lib/format";

const TABS = [
  { key: "draft", label: "Needs approval", statuses: ["draft"] },
  { key: "approved", label: "Approved", statuses: ["approved"] },
  { key: "sent", label: "Sent", statuses: ["sent"] },
  { key: "problems", label: "Blocked / failed", statuses: ["blocked", "failed"] },
] as const;

const channelIcon = { email: Mail, sms: MessageSquare, linkedin: Share2, call: MessageSquare };

export default function Outreach() {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("draft");
  const statuses = TABS.find((t) => t.key === tab)!.statuses;
  const q = useQuery({
    queryKey: ["outreach", tab],
    queryFn: async () => {
      const { data, error } = await supabase.from("lf_outreach").select("*, lead:lf_leads(id, business_name, city, state, email, phone)")
        .in("status", statuses as unknown as string[]).order("created_at", { ascending: false }).limit(100);
      if (error) throw new Error(error.message);
      return data as OutreachRow[];
    },
  });
  const followUps = useQuery({
    queryKey: ["followups-due"],
    queryFn: async () => {
      const { data, error } = await supabase.from("lf_follow_ups").select("id, due_at, channel, note, lead:lf_leads(id, business_name)")
        .is("done_at", null).lte("due_at", new Date(Date.now() + 7 * 864e5).toISOString()).order("due_at").limit(30);
      if (error) throw new Error(error.message);
      return data as unknown as { id: string; due_at: string; channel: string | null; note: string | null; lead: { id: string; business_name: string } }[];
    },
  });

  return (
    <>
      <PageHeader title="Outreach" description="Every message is drafted by AI, reviewed by a person, and checked against opt-outs before it goes out." />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div>
          <div className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1" role="tablist">
            {TABS.map((t) => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
                className={clsx("whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium", tab === t.key ? "bg-white text-ink shadow-sm" : "text-slate-600 hover:text-ink")}>{t.label}</button>
            ))}
          </div>
          {q.error ? <ErrorBox error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div> :
            !q.data?.length ? <Card><EmptyState icon={<Send className="h-5 w-5" />} title="Nothing here" description={tab === "draft" ? "Draft a message from any lead's profile." : undefined} /></Card> :
              <div className="space-y-4">{q.data.map((o) => <OutreachCard key={o.id} o={o} />)}</div>}
        </div>
        <aside>
          <Card>
            <CardHeader title="Follow-ups this week" />
            {followUps.isLoading ? <div className="p-4"><Skeleton className="h-20" /></div> : !followUps.data?.length ? <p className="px-5 py-5 text-sm text-slate-500">Nothing due in the next 7 days.</p> : (
              <ul className="divide-y divide-slate-100">
                {followUps.data.map((f) => (
                  <li key={f.id}><Link to={`/leadfinder/leads/${f.lead.id}`} className="block px-5 py-3 hover:bg-slate-50">
                    <div className="flex items-center gap-2 text-sm font-medium"><CalendarClock className={clsx("h-4 w-4", new Date(f.due_at) < new Date() ? "text-rose-600" : "text-slate-400")} />{f.lead.business_name}</div>
                    <div className="mt-0.5 text-xs text-slate-500">{fmtDate(f.due_at, true)}{f.channel ? ` · ${humanize(f.channel)}` : ""}{f.note ? ` · ${f.note}` : ""}</div>
                  </Link></li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>
    </>
  );
}

function OutreachCard({ o }: { o: OutreachRow }) {
  const qc = useQueryClient();
  const { canWrite } = useAuth();
  const [subject, setSubject] = useState(o.subject ?? "");
  const [body, setBody] = useState(o.body);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [copied, setCopied] = useState(false);
  const Icon = channelIcon[o.channel];

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action); setError(null);
    try {
      await callFunction("leadfinder-outreach", { action, id: o.id, ...extra });
      qc.invalidateQueries({ queryKey: ["outreach"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["lead", o.lead_id] });
    } catch (e) { setError(e); qc.invalidateQueries({ queryKey: ["outreach"] }); }
    setBusy(null);
  }

  const smsLen = o.channel === "sms" ? body.length : null;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="h-4 w-4 shrink-0 text-slate-400" />
          <Link to={`/leadfinder/leads/${o.lead_id}`} className="truncate text-sm font-semibold hover:text-brand-600">{o.lead?.business_name}</Link>
          <span className="text-xs text-slate-500">{OUTREACH_KINDS.find((k) => k.value === o.kind)?.label}</span>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          {o.to_address ? <span>To {o.to_address}</span> : o.channel !== "linkedin" && <Badge className="bg-amber-50 text-amber-800 ring-amber-200">No {o.channel === "email" ? "email" : "phone"} on file</Badge>}
          <span>{relative(o.sent_at ?? o.created_at)}</span>
        </div>
      </div>
      <div className="space-y-3 p-5">
        {o.status === "draft" && canWrite ? (
          <>
            {o.channel === "email" && <Input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" placeholder="Subject" maxLength={200} />}
            <Textarea rows={o.channel === "sms" ? 3 : 8} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Message" maxLength={5000} />
            {smsLen != null && <p className={clsx("text-xs", smsLen > 320 ? "text-rose-600" : "text-slate-400")}>{smsLen} characters{smsLen > 160 ? ` · ${Math.ceil(smsLen / 153)} segments` : ""}</p>}
            {o.channel === "email" && <p className="text-xs text-slate-400">Your company name, mailing address and an unsubscribe link are added automatically when sent.</p>}
          </>
        ) : (
          <>
            {o.subject && <div className="text-sm font-medium">{o.subject}</div>}
            <p className="whitespace-pre-line text-sm text-slate-700">{o.body}</p>
          </>
        )}
        {o.error && <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">{o.error}</p>}
        {error != null && <ErrorBox error={error} />}
      </div>
      {canWrite && (o.status === "draft" || o.status === "approved") && (
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3">
          {o.status === "draft" && <>
            <Button variant="ghost" size="sm" onClick={() => act("reject")} loading={busy === "reject"}><X className="h-4 w-4" />Reject</Button>
            <Button size="sm" onClick={() => act("approve", { subject: o.channel === "email" ? subject : null, body })} loading={busy === "approve"}><Check className="h-4 w-4" />Approve</Button>
          </>}
          {o.status === "approved" && (o.channel === "email" || o.channel === "sms") && (
            <Button size="sm" onClick={() => act("send")} loading={busy === "send"}><Send className="h-4 w-4" />Send {o.channel === "email" ? "email" : "text"}</Button>
          )}
          {o.status === "approved" && o.channel === "linkedin" && <>
            <Button variant="secondary" size="sm" onClick={async () => { await navigator.clipboard.writeText(o.body); setCopied(true); }}><Copy className="h-4 w-4" />{copied ? "Copied" : "Copy text"}</Button>
            <Button size="sm" onClick={() => act("mark_sent")} loading={busy === "mark_sent"}><Check className="h-4 w-4" />Mark as sent</Button>
          </>}
        </div>
      )}
    </Card>
  );
}
