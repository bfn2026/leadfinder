import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell } from "recharts";
import { Users, Sparkles, Flame, PhoneCall, BadgeDollarSign, Percent, Search, CalendarClock, Send, CheckCircle2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { DashboardStats } from "@/lib/types";
import { Card, CardHeader, ErrorBox, Skeleton, PageHeader, Button, EmptyState } from "@/components/ui";
import { BANDS, SOURCE_LABELS, STATUSES, INDUSTRIES } from "@/lib/constants";
import { fmtNumber } from "@/lib/format";
import type { ReactNode } from "react";

function Kpi({ label, value, icon, hint, to }: { label: string; value: ReactNode; icon: ReactNode; hint?: string; to?: string }) {
  const body = (
    <Card className="h-full p-4 transition-shadow hover:shadow-md">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        <span className="text-slate-400">{icon}</span>
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-400">{hint}</div>}
    </Card>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

const tooltipStyle = { borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12, boxShadow: "0 4px 12px rgba(15,23,42,0.08)" };

export default function Dashboard() {
  const q = useQuery({
    queryKey: ["dashboard"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("lf_dashboard_stats");
      if (error) throw new Error(error.message);
      return data as DashboardStats;
    },
  });
  const s = q.data;

  return (
    <>
      <PageHeader title="Dashboard" description="Pipeline health across every sourced lead."
        actions={<Link to="/leadfinder/search"><Button><Search className="h-4 w-4" />Find leads</Button></Link>} />
      {q.error && <div className="mb-6"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {q.isLoading || !s ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[92px]" />) : (
          <>
            <Kpi label="Total leads" value={fmtNumber(s.total)} icon={<Users className="h-4 w-4" />} to="/leadfinder/leads" />
            <Kpi label="New" value={fmtNumber(s.new)} icon={<Sparkles className="h-4 w-4" />} to="/leadfinder/leads?status=new" />
            <Kpi label="Qualified" value={fmtNumber(s.qualified)} icon={<CheckCircle2 className="h-4 w-4" />} hint="Past New, or score 60+" />
            <Kpi label="High intent" value={fmtNumber(s.high_intent)} icon={<Flame className="h-4 w-4" />} hint="Score 80+" to="/leadfinder/leads?band=hot" />
            <Kpi label="Contacted" value={fmtNumber(s.contacted)} icon={<PhoneCall className="h-4 w-4" />} />
            <Kpi label="Converted" value={fmtNumber(s.converted)} icon={<BadgeDollarSign className="h-4 w-4" />} hint="Status Funded" to="/leadfinder/leads?status=funded" />
            <Kpi label="Conversion rate" value={`${s.conversion_rate}%`} icon={<Percent className="h-4 w-4" />} hint="Funded ÷ contacted" />
            <Kpi label="Needs action" value={fmtNumber(s.follow_ups_due + s.outreach_pending)} icon={<CalendarClock className="h-4 w-4" />}
              hint={`${s.follow_ups_due} follow-ups due · ${s.outreach_pending} drafts`} to="/leadfinder/outreach" />
          </>
        )}
      </div>

      {s && s.total === 0 ? (
        <Card className="mt-6">
          <EmptyState icon={<Search className="h-5 w-5" />} title="No leads yet"
            description="Run your first search to pull real businesses from Google Places into your pipeline."
            action={<Link to="/leadfinder/search"><Button>Find leads</Button></Link>} />
        </Card>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Leads discovered" description="Per week, last 12 weeks" />
            <div className="h-64 p-4">
              {s ? (
                <ResponsiveContainer>
                  <BarChart data={s.by_week.map((w) => ({ ...w, label: new Date(w.week + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) }))}>
                    <CartesianGrid vertical={false} stroke="#eef2f7" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} stroke="#64748b" />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} stroke="#64748b" width={32} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#f1f5f9" }} />
                    <Bar dataKey="count" name="Leads" fill="#0b5fff" radius={[4, 4, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              ) : <Skeleton className="h-full" />}
            </div>
          </Card>

          <Card>
            <CardHeader title="Pipeline by status" />
            <div className="space-y-2.5 p-5">
              {s ? STATUSES.map((st) => {
                const n = s.by_status[st.value] ?? 0;
                const pct = s.total ? (n / s.total) * 100 : 0;
                return (
                  <Link key={st.value} to={`/leadfinder/leads?status=${st.value}`} className="group grid grid-cols-[140px_1fr_48px] items-center gap-3 text-sm">
                    <span className="truncate text-slate-600 group-hover:text-ink">{st.label}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} /></span>
                    <span className="text-right tabular-nums text-slate-700">{fmtNumber(n)}</span>
                  </Link>
                );
              }) : <Skeleton className="h-48" />}
            </div>
          </Card>

          <Card>
            <CardHeader title="Lead score bands" description="AI-assisted qualification" />
            <div className="h-56 p-4">
              {s ? (
                <ResponsiveContainer>
                  <BarChart layout="vertical" data={(["hot", "warm", "potential", "low"] as const).map((b) => ({ band: b, label: `${BANDS[b].label.replace(" Lead", "").replace(" Priority", "")} ${BANDS[b].range}`, count: s.by_band[b] ?? 0 }))}>
                    <XAxis type="number" allowDecimals={false} hide />
                    <YAxis type="category" dataKey="label" width={120} tickLine={false} axisLine={false} fontSize={12} stroke="#475569" />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#f8fafc" }} />
                    <Bar dataKey="count" name="Leads" radius={[0, 4, 4, 0]} maxBarSize={22}>
                      {(["hot", "warm", "potential", "low"] as const).map((b) => <Cell key={b} fill={BANDS[b].color} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : <Skeleton className="h-full" />}
            </div>
          </Card>

          <Card>
            <CardHeader title="Lead sources" description="Where each lead came from" />
            <div className="p-5">
              {s ? (
                <table className="w-full text-sm">
                  <tbody>
                    {Object.entries(s.by_source).sort((a, b) => b[1] - a[1]).map(([src, n]) => (
                      <tr key={src} className="border-b border-slate-100 last:border-0">
                        <td className="py-2 text-slate-700">{SOURCE_LABELS[src] ?? src}</td>
                        <td className="py-2 text-right tabular-nums">{fmtNumber(n)}</td>
                        <td className="w-16 py-2 text-right tabular-nums text-slate-400">{s.total ? Math.round((n / s.total) * 100) : 0}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <Skeleton className="h-24" />}
              {s && Object.keys(s.by_industry).length > 0 && (
                <>
                  <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">Top industries</h3>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(s.by_industry).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                      <span key={k} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700">
                        {INDUSTRIES.find((i) => i.key === k)?.label ?? (k === "unknown" ? "Other" : k)} · {fmtNumber(n)}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          </Card>
        </div>
      )}
      {s && s.outreach_pending > 0 && (
        <Link to="/leadfinder/outreach" className="mt-6 flex items-center gap-2 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-brand-700">
          <Send className="h-4 w-4" />{s.outreach_pending} outreach draft{s.outreach_pending === 1 ? "" : "s"} waiting for approval
        </Link>
      )}
    </>
  );
}
