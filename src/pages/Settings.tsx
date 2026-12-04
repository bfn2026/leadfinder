import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus, Trash2, ShieldBan, KeyRound } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import { useAuth } from "@/auth/AuthProvider";
import { Button, Card, CardHeader, ErrorBox, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { toE164, emailIsValid } from "@shared/normalize.ts";

export default function Settings() {
  const { isAdmin, canWrite, session } = useAuth();
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["team"], queryFn: async () => {
    const { data, error } = await supabase.from("lf_team_members").select("*").order("created_at");
    if (error) throw new Error(error.message); return data as { user_id: string; email: string; role: string; created_at: string }[];
  } });
  const supp = useQuery({ queryKey: ["suppressions"], queryFn: async () => {
    const { data, error } = await supabase.from("lf_suppressions").select("*").order("created_at", { ascending: false }).limit(200);
    if (error) throw new Error(error.message); return data as { id: string; type: string; value: string; reason: string; source: string; created_at: string }[];
  } });
  const audit = useQuery({ enabled: isAdmin, queryKey: ["audit"], queryFn: async () => {
    const { data, error } = await supabase.from("lf_audit_log").select("*").order("created_at", { ascending: false }).limit(50);
    if (error) throw new Error(error.message); return data as { id: number; action: string; entity: string; entity_id: string | null; created_at: string; actor_id: string | null }[];
  } });

  const [invite, setInvite] = useState({ email: "", role: "manager" });
  const [sv, setSv] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function teamAction(body: Record<string, unknown>, key: string) {
    setBusy(key); setErr(null);
    try { await callFunction("leadfinder-team", body); qc.invalidateQueries({ queryKey: ["team"] }); if (body.action === "invite") setInvite({ email: "", role: "manager" }); }
    catch (e) { setErr(e); }
    setBusy(null);
  }

  async function addSuppression(e: FormEvent) {
    e.preventDefault(); setErr(null);
    const v = sv.trim().toLowerCase();
    const phone = toE164(v);
    const row = emailIsValid(v) ? { type: "email", value: v } : phone ? { type: "phone", value: phone } : null;
    if (!row) return setErr(new Error("Enter an email address or a 10-digit US phone number."));
    const { error } = await supabase.from("lf_suppressions").insert({ ...row, reason: "opt_out", source: "manual" });
    if (error && error.code !== "23505") return setErr(new Error(error.message));
    setSv(""); qc.invalidateQueries({ queryKey: ["suppressions"] });
  }
  async function removeSuppression(id: string) {
    const { error } = await supabase.from("lf_suppressions").delete().eq("id", id);
    if (error) setErr(new Error(error.message)); else qc.invalidateQueries({ queryKey: ["suppressions"] });
  }

  return (
    <>
      <PageHeader title="Settings" description="Team access, opt-outs and the audit trail." />
      {err != null && <div className="mb-4"><ErrorBox error={err} /></div>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Team" description="Admin: everything. Manager: search, edit, approve and send. Viewer: read only." />
          {isAdmin && (
            <form onSubmit={(e) => { e.preventDefault(); teamAction({ action: "invite", email: invite.email.trim(), role: invite.role }, "invite"); }} className="grid gap-2 border-b border-slate-100 p-4 sm:grid-cols-[1fr_120px_auto]">
              <Input type="email" required placeholder="name@company.com" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} aria-label="Email to invite" />
              <Select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })} aria-label="Role"><option value="admin">Admin</option><option value="manager">Manager</option><option value="viewer">Viewer</option></Select>
              <Button type="submit" loading={busy === "invite"}><UserPlus className="h-4 w-4" />Invite</Button>
            </form>
          )}
          {team.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : (
            <ul className="divide-y divide-slate-100">
              {team.data?.map((m) => (
                <li key={m.user_id} className="flex items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{m.email}</div><div className="text-xs text-slate-500">Added {fmtDate(m.created_at)}</div></div>
                  {isAdmin && m.user_id !== session?.user.id ? (
                    <>
                      <Select className="h-8 w-28 text-xs" value={m.role} onChange={(e) => teamAction({ action: "set_role", user_id: m.user_id, role: e.target.value }, m.user_id)} aria-label={`Role for ${m.email}`}>
                        <option value="admin">Admin</option><option value="manager">Manager</option><option value="viewer">Viewer</option>
                      </Select>
                      <Button size="sm" variant="ghost" onClick={() => teamAction({ action: "remove", user_id: m.user_id }, m.user_id)} aria-label={`Remove ${m.email}`}><Trash2 className="h-4 w-4" /></Button>
                    </>
                  ) : <span className="text-xs capitalize text-slate-500">{m.role}{m.user_id === session?.user.id ? " (you)" : ""}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Opt-out list" description="Never contacted again by email or text. Unsubscribe links and STOP replies land here automatically." />
          {canWrite && (
            <form onSubmit={addSuppression} className="flex gap-2 border-b border-slate-100 p-4">
              <Input value={sv} onChange={(e) => setSv(e.target.value)} placeholder="Email or phone number" aria-label="Email or phone to suppress" />
              <Button type="submit" variant="secondary"><ShieldBan className="h-4 w-4" />Add</Button>
            </form>
          )}
          {supp.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : !supp.data?.length ? <p className="px-4 py-5 text-sm text-slate-500">No opt-outs yet.</p> : (
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
              {supp.data.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1"><div className="truncate">{s.value}</div><div className="text-xs text-slate-500">{s.type} · {s.source.replace(/_/g, " ")} · {fmtDate(s.created_at)}</div></div>
                  {isAdmin && <Button size="sm" variant="ghost" onClick={() => removeSuppression(s.id)} aria-label={`Remove ${s.value}`}><Trash2 className="h-4 w-4" /></Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {isAdmin && (
          <Card className="lg:col-span-2">
            <CardHeader title="Audit log" description="Last 50 actions" />
            {audit.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Action</th><th className="px-4 py-2">Record</th><th className="px-4 py-2">By</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {audit.data?.map((a) => (
                      <tr key={a.id}><td className="whitespace-nowrap px-4 py-2 text-slate-500">{fmtDate(a.created_at, true)}</td><td className="px-4 py-2">{a.action}</td>
                        <td className="px-4 py-2 font-mono text-xs text-slate-500">{a.entity_id?.slice(0, 8) ?? "—"}</td>
                        <td className="px-4 py-2 text-slate-500">{team.data?.find((m) => m.user_id === a.actor_id)?.email ?? (a.actor_id ? "former member" : "system")}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}

        <Card className="lg:col-span-2">
          <CardHeader title="API keys" />
          <div className="flex items-start gap-3 p-5 text-sm text-slate-600">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <p>API keys are stored only as Supabase Edge Function secrets and never reach this browser. Required: GOOGLE_PLACES_API_KEY, ANTHROPIC_API_KEY, UNSUBSCRIBE_SIGNING_SECRET, LEADFINDER_SENDER_ADDRESS. For sending: RESEND_API_KEY and LEADFINDER_SENDER_EMAIL (email), TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_MESSAGING_SERVICE_SID (SMS). See the README for setup.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
