import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Plus, Search as SearchIcon, Trash2, Users, X, Globe, Phone, Mail } from "lucide-react";
import { buildLeadQuery, fetchAllLeads, PAGE_SIZE, type LeadFilters } from "@/lib/leadQuery";
import { supabase } from "@/lib/supabase";
import type { Lead, LeadStatus } from "@/lib/types";
import { INDUSTRIES, STATUSES, BANDS, SOURCE_LABELS, US_STATES } from "@/lib/constants";
import { toCsv, download, exportXlsx } from "@/lib/exportLeads";
import { useAuth } from "@/auth/AuthProvider";
import { Button, Card, EmptyState, ErrorBox, Input, Modal, PageHeader, Pagination, Select, Skeleton } from "@/components/ui";
import { ScoreBadge, StatusBadge } from "@/components/badges";
import { AddLeadModal } from "@/components/AddLeadModal";
import { fmtDate } from "@/lib/format";

const FILTER_KEYS: (keyof LeadFilters)[] = ["q", "industry", "state", "city", "zip", "status", "band", "source", "verification", "has", "search", "sort"];

export default function Leads() {
  const { canWrite } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const filters: LeadFilters = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? undefined]).filter(([, v]) => v));
  const page = Number(params.get("page") ?? 0);
  const [qText, setQText] = useState(filters.q ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const setFilter = (k: keyof LeadFilters | "page", v: string | undefined) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== "page") next.delete("page");
    setParams(next, { replace: true });
    setSelected(new Set());
  };

  useEffect(() => {
    const t = setTimeout(() => { if ((filters.q ?? "") !== qText) setFilter("q", qText || undefined); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qText]);

  const key = JSON.stringify(filters);
  const q = useQuery({
    queryKey: ["leads", key, page],
    queryFn: async () => {
      const { data, error, count } = await buildLeadQuery(filters, { count: true }).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      return { rows: data as Lead[], total: count ?? 0 };
    },
    placeholderData: (prev) => prev,
  });
  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;
  const activeFilters = FILTER_KEYS.filter((k) => k !== "sort" && k !== "q" && filters[k]).length;

  async function bulkStatus(status: LeadStatus) {
    setBusy("status"); setActionError(null);
    const { error } = await supabase.from("lf_leads").update({ status }).in("id", [...selected]);
    setBusy(null);
    if (error) return setActionError(new Error(error.message));
    setSelected(new Set());
    qc.invalidateQueries({ queryKey: ["leads"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  }

  async function bulkDelete() {
    setBusy("delete"); setActionError(null);
    const { error } = await supabase.from("lf_leads").delete().in("id", [...selected]);
    setBusy(null); setConfirmDelete(false);
    if (error) return setActionError(new Error(error.message));
    setSelected(new Set());
    qc.invalidateQueries({ queryKey: ["leads"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  }

  async function doExport(kind: "csv" | "xlsx") {
    setBusy(kind); setActionError(null);
    try {
      let leads = await fetchAllLeads(filters);
      if (selected.size) leads = leads.filter((l) => selected.has(l.id));
      const name = `leadfinder-${new Date().toISOString().slice(0, 10)}`;
      if (kind === "csv") download(`${name}.csv`, new Blob([toCsv(leads)], { type: "text/csv;charset=utf-8" }));
      else await exportXlsx(leads, `${name}.xlsx`);
      await supabase.rpc("lf_audit", { _action: "lead.export", _entity: "lf_leads", _entity_id: null, _meta: { format: kind, rows: leads.length } });
    } catch (e) { setActionError(e); }
    setBusy(null);
  }

  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));

  return (
    <>
      <PageHeader title="Leads" description="Every lead here comes from a named source. Click a row for the full profile."
        actions={<>
          <Button variant="secondary" onClick={() => doExport("csv")} loading={busy === "csv"} disabled={!total}><Download className="h-4 w-4" />CSV</Button>
          <Button variant="secondary" onClick={() => doExport("xlsx")} loading={busy === "xlsx"} disabled={!total}><FileSpreadsheet className="h-4 w-4" />Excel</Button>
          {canWrite && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add lead</Button>}
        </>} />

      <Card className="mb-4 p-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2">
            <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input value={qText} onChange={(e) => setQText(e.target.value)} placeholder="Search name, city, phone, website…" className="pl-9" aria-label="Search leads" />
          </div>
          <Select value={filters.industry ?? ""} onChange={(e) => setFilter("industry", e.target.value)} aria-label="Industry">
            <option value="">All industries</option>{INDUSTRIES.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
          </Select>
          <Select value={filters.state ?? ""} onChange={(e) => setFilter("state", e.target.value)} aria-label="State">
            <option value="">All states</option>{US_STATES.map((s) => <option key={s.abbr} value={s.abbr}>{s.name}</option>)}
          </Select>
          <Select value={filters.status ?? ""} onChange={(e) => setFilter("status", e.target.value)} aria-label="Status">
            <option value="">All statuses</option>{STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
          <Select value={filters.band ?? ""} onChange={(e) => setFilter("band", e.target.value)} aria-label="Score band">
            <option value="">All scores</option>
            {(Object.keys(BANDS) as (keyof typeof BANDS)[]).map((b) => <option key={b} value={b}>{BANDS[b].label} ({BANDS[b].range})</option>)}
            <option value="unscored">Unscored</option>
          </Select>
          <Input value={filters.city ?? ""} onChange={(e) => setFilter("city", e.target.value || undefined)} placeholder="City" aria-label="City" />
          <Input value={filters.zip ?? ""} onChange={(e) => setFilter("zip", e.target.value.replace(/\D/g, "").slice(0, 5) || undefined)} placeholder="ZIP" aria-label="ZIP" inputMode="numeric" />
          <Select value={filters.source ?? ""} onChange={(e) => setFilter("source", e.target.value)} aria-label="Source">
            <option value="">All sources</option>{Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Select value={filters.has ?? ""} onChange={(e) => setFilter("has", e.target.value)} aria-label="Contact info">
            <option value="">Any contact info</option><option value="phone">Has phone</option><option value="email">Has email</option>
            <option value="website">Has website</option><option value="followup">Has follow-up scheduled</option>
          </Select>
          <Select value={filters.verification ?? ""} onChange={(e) => setFilter("verification", e.target.value)} aria-label="Verification">
            <option value="">Any verification</option><option value="verified">Verified</option><option value="partial">Partly verified</option><option value="unverified">Unverified</option>
          </Select>
          <Select value={filters.sort ?? "score.desc"} onChange={(e) => setFilter("sort", e.target.value)} aria-label="Sort">
            <option value="score.desc">Highest score</option><option value="discovered_at.desc">Newest</option>
            <option value="business_name.asc">Name A–Z</option><option value="next_follow_up_at.asc">Next follow-up</option><option value="updated_at.desc">Recently updated</option>
          </Select>
        </div>
        {(activeFilters > 0 || filters.q) && (
          <button className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-ink" onClick={() => { setQText(""); setParams(new URLSearchParams(), { replace: true }); }}>
            <X className="h-3 w-3" />Clear filters{filters.search ? " (including search batch)" : ""}
          </button>
        )}
      </Card>

      {selected.size > 0 && canWrite && (
        <div className="sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand-100 bg-brand-50 px-4 py-2.5 text-sm lg:top-2">
          <span className="font-medium text-brand-700">{selected.size} selected</span>
          <Select className="h-8 w-auto text-xs" value="" onChange={(e) => e.target.value && bulkStatus(e.target.value as LeadStatus)} aria-label="Set status" disabled={busy === "status"}>
            <option value="">Set status…</option>{STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
          <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(true)} className="text-rose-700"><Trash2 className="h-4 w-4" />Delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}
      {actionError != null && <div className="mb-3"><ErrorBox error={actionError} /></div>}

      <Card className="overflow-hidden">
        {q.error ? <div className="p-4"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div> : q.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Users className="h-5 w-5" />} title={activeFilters || filters.q ? "No leads match these filters" : "No leads yet"}
            description={activeFilters || filters.q ? "Try removing a filter." : "Run a search to bring in real businesses."}
            action={!(activeFilters || filters.q) && <Link to="/leadfinder/search"><Button>Find leads</Button></Link>} />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr>
                    {canWrite && <th className="w-10 px-4 py-2.5"><input type="checkbox" aria-label="Select page" checked={allOnPage} onChange={() => {
                      const next = new Set(selected); rows.forEach((r) => (allOnPage ? next.delete(r.id) : next.add(r.id))); setSelected(next);
                    }} className="h-4 w-4 rounded border-slate-300" /></th>}
                    <th className="px-4 py-2.5">Business</th><th className="px-4 py-2.5">Location</th><th className="px-4 py-2.5">Contact</th>
                    <th className="px-4 py-2.5">Score</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Follow-up</th><th className="px-4 py-2.5">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      {canWrite && <td className="px-4 py-3"><input type="checkbox" aria-label={`Select ${l.business_name}`} checked={selected.has(l.id)} onChange={() => {
                        const next = new Set(selected); if (next.has(l.id)) next.delete(l.id); else next.add(l.id); setSelected(next);
                      }} className="h-4 w-4 rounded border-slate-300" /></td>}
                      <td className="max-w-[260px] px-4 py-3">
                        <Link to={`/leadfinder/leads/${l.id}`} className="block truncate font-medium text-ink hover:text-brand-600">{l.business_name}</Link>
                        <span className="text-xs text-slate-500">{INDUSTRIES.find((i) => i.key === l.industry)?.label ?? l.business_type ?? "—"}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{[l.city, l.state].filter(Boolean).join(", ") || "—"}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 text-slate-400">
                          <Phone className={`h-4 w-4 ${l.phone_e164 ? "text-emerald-600" : ""}`} aria-label={l.phone_e164 ? "Has phone" : "No phone"} />
                          <Mail className={`h-4 w-4 ${l.email ? "text-emerald-600" : ""}`} aria-label={l.email ? "Has email" : "No email"} />
                          <Globe className={`h-4 w-4 ${l.website_domain ? "text-emerald-600" : ""}`} aria-label={l.website_domain ? "Has website" : "No website"} />
                        </div>
                      </td>
                      <td className="px-4 py-3"><ScoreBadge score={l.score} band={l.score_band} /></td>
                      <td className="px-4 py-3"><StatusBadge status={l.status} /></td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{fmtDate(l.next_follow_up_at)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{SOURCE_LABELS[l.primary_source] ?? l.primary_source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {rows.map((l) => (
                <li key={l.id} className="flex items-start gap-3 px-4 py-3">
                  {canWrite && <input type="checkbox" aria-label={`Select ${l.business_name}`} checked={selected.has(l.id)} onChange={() => {
                    const next = new Set(selected); if (next.has(l.id)) next.delete(l.id); else next.add(l.id); setSelected(next);
                  }} className="mt-1 h-4 w-4 rounded border-slate-300" />}
                  <Link to={`/leadfinder/leads/${l.id}`} className="min-w-0 flex-1">
                    <div className="truncate font-medium text-ink">{l.business_name}</div>
                    <div className="text-xs text-slate-500">{[l.city, l.state].filter(Boolean).join(", ")}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5"><ScoreBadge score={l.score} band={l.score_band} /><StatusBadge status={l.status} /></div>
                  </Link>
                </li>
              ))}
            </ul>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => setFilter("page", String(p))} />
          </>
        )}
      </Card>

      <AddLeadModal open={adding} onClose={() => setAdding(false)} />
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete ${selected.size} lead${selected.size === 1 ? "" : "s"}?`}
        footer={<><Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="danger" onClick={bulkDelete} loading={busy === "delete"}>Delete permanently</Button></>}>
        <p className="text-sm text-slate-600">This removes the leads with their notes, follow-ups and history. It can't be undone. Opt-out records are kept. The deletion is recorded in the audit log.</p>
      </Modal>
    </>
  );
}
