import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Sparkles, MapPin, Building2, Hash, Wallet, CheckCircle2, AlertTriangle, ArrowRight } from "lucide-react";
import { parseQuery } from "@shared/query.ts";
import { INDUSTRIES, FUNDING_CATEGORIES, US_STATES } from "@/lib/constants";
import { callFunction } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import type { SearchResult } from "@/lib/types";
import { useAuth } from "@/auth/AuthProvider";
import { Button, Card, CardHeader, ErrorBox, Input, Label, PageHeader, Select, Spinner, Badge, EmptyState } from "@/components/ui";
import { fmtNumber, relative } from "@/lib/format";

const EXAMPLE = "Find 500 restaurant businesses in Florida that may need working capital or equipment financing.";

export default function SearchPage() {
  const { canWrite } = useAuth();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [industry, setIndustry] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [state, setState] = useState("");
  const [city, setCity] = useState("");
  const [zip, setZip] = useState("");
  const [count, setCount] = useState(50);
  const [funding, setFunding] = useState<string[]>([]);
  const [requirePhone, setRequirePhone] = useState(true);
  const [requireWebsite, setRequireWebsite] = useState(false);
  const [minReviews, setMinReviews] = useState(0);
  const [scoring, setScoring] = useState<{ done: number; total: number } | null>(null);

  const parsed = useMemo(() => (text.trim().length > 8 ? parseQuery(text) : null), [text]);

  // Natural-language text fills the form; anything typed in the form wins.
  const effective = {
    industry: industry || parsed?.industryKey || "",
    businessType: businessType || parsed?.freeTextIndustry || "",
    state: state || parsed?.stateAbbr || "",
    city: city || parsed?.city || "",
    zip: zip || parsed?.zip || "",
    count: parsed?.count && count === 50 ? parsed.count : count,
    funding: funding.length ? funding : parsed?.fundingCategories ?? [],
  };

  const history = useQuery({
    queryKey: ["searches"],
    queryFn: async () => {
      const { data, error } = await supabase.from("lf_searches").select("*").order("created_at", { ascending: false }).limit(8);
      if (error) throw new Error(error.message);
      return data;
    },
  });

  const run = useMutation({
    mutationFn: () => callFunction<SearchResult>("leadfinder-search", {
      query: text.trim() || undefined,
      industry: effective.industry || undefined,
      businessType: effective.businessType || undefined,
      state: effective.state || undefined,
      city: effective.city || undefined,
      zip: effective.zip || undefined,
      count: effective.count,
      fundingCategories: effective.funding.length ? effective.funding : undefined,
      requirePhone, requireWebsite, minReviews: minReviews || undefined,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["searches"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["leads"] });
    },
  });

  async function scoreWithAi(ids: string[]) {
    setScoring({ done: 0, total: ids.length });
    for (let i = 0; i < ids.length; i += 10) {
      try {
        await callFunction("leadfinder-score", { lead_ids: ids.slice(i, i + 10), ai: true });
      } catch (e) {
        setScoring(null);
        alertError(e);
        return;
      }
      setScoring({ done: Math.min(ids.length, i + 10), total: ids.length });
    }
    qc.invalidateQueries({ queryKey: ["leads"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  }
  const [scoreError, setScoreError] = useState<unknown>(null);
  const alertError = (e: unknown) => setScoreError(e);

  function submit(e: FormEvent) {
    e.preventDefault();
    setScoreError(null);
    run.mutate();
  }

  const canSubmit = canWrite && (effective.industry || effective.businessType) && (effective.state || effective.city || effective.zip);
  const r = run.data;

  return (
    <>
      <PageHeader title="Find leads" description="Search real businesses from Google Places. Only sourced records are saved, and you'll see exactly how many were found." />
      {!canWrite && <div className="mb-6"><ErrorBox error="Your role is Viewer. Ask an admin for Manager access to run searches." /></div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <form onSubmit={submit} className="space-y-6">
          <Card className="p-5">
            <Label htmlFor="nl">Describe who you're looking for</Label>
            <div className="relative">
              <Sparkles className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-brand-500" />
              <textarea id="nl" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={EXAMPLE}
                className="block w-full resize-none rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" />
            </div>
            {!text && <button type="button" onClick={() => setText(EXAMPLE)} className="mt-2 text-xs font-medium text-brand-600 hover:underline">Use the example</button>}
            {parsed && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500">Understood as:</span>
                {parsed.count && <Badge className="bg-slate-50 text-slate-700 ring-slate-200"><Hash className="h-3 w-3" />{parsed.count} leads</Badge>}
                {(parsed.industryKey || parsed.freeTextIndustry) && <Badge className="bg-slate-50 text-slate-700 ring-slate-200"><Building2 className="h-3 w-3" />{INDUSTRIES.find((i) => i.key === parsed.industryKey)?.label ?? parsed.freeTextIndustry}</Badge>}
                {(parsed.city || parsed.stateAbbr || parsed.zip) && <Badge className="bg-slate-50 text-slate-700 ring-slate-200"><MapPin className="h-3 w-3" />{[parsed.city, parsed.stateAbbr, parsed.zip].filter(Boolean).join(", ")}</Badge>}
                {parsed.fundingCategories.map((f) => <Badge key={f} className="bg-brand-50 text-brand-700 ring-brand-100"><Wallet className="h-3 w-3" />{FUNDING_CATEGORIES[f]}</Badge>)}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Search details" description="Optional. Fields you set here override the sentence above." />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <div>
                <Label htmlFor="industry">Industry</Label>
                <Select id="industry" value={industry} onChange={(e) => setIndustry(e.target.value)}>
                  <option value="">{parsed?.industryKey ? `From sentence: ${INDUSTRIES.find((i) => i.key === parsed.industryKey)?.label}` : "Choose…"}</option>
                  {INDUSTRIES.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
                </Select>
              </div>
              <div>
                <Label htmlFor="btype" hint="overrides industry">Business type</Label>
                <Input id="btype" value={businessType} onChange={(e) => setBusinessType(e.target.value)} placeholder={parsed?.freeTextIndustry ?? "e.g. food trucks"} maxLength={80} />
              </div>
              <div>
                <Label htmlFor="state">State</Label>
                <Select id="state" value={state} onChange={(e) => setState(e.target.value)}>
                  <option value="">{parsed?.stateAbbr ? `From sentence: ${parsed.stateAbbr}` : "Any"}</option>
                  {US_STATES.map((s) => <option key={s.abbr} value={s.abbr}>{s.name}</option>)}
                </Select>
              </div>
              <div className="grid grid-cols-[1fr_110px] gap-3">
                <div>
                  <Label htmlFor="city">City</Label>
                  <Input id="city" value={city} onChange={(e) => setCity(e.target.value)} placeholder={parsed?.city ?? "All cities"} maxLength={80} />
                </div>
                <div>
                  <Label htmlFor="zip">ZIP</Label>
                  <Input id="zip" value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, "").slice(0, 5))} placeholder={parsed?.zip ?? ""} inputMode="numeric" />
                </div>
              </div>
              <div>
                <Label htmlFor="count" hint="max 1,000">Number of leads</Label>
                <Input id="count" type="number" min={1} max={1000} value={effective.count} onChange={(e) => setCount(Math.max(1, Math.min(1000, Number(e.target.value) || 1)))} />
              </div>
              <div>
                <Label htmlFor="minrev">Minimum Google reviews</Label>
                <Input id="minrev" type="number" min={0} value={minReviews} onChange={(e) => setMinReviews(Math.max(0, Number(e.target.value) || 0))} />
              </div>
              <fieldset className="sm:col-span-2">
                <legend className="mb-1.5 text-xs font-medium text-slate-700">Funding category</legend>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(FUNDING_CATEGORIES).map(([k, label]) => {
                    const on = effective.funding.includes(k as never);
                    return (
                      <button type="button" key={k} onClick={() => setFunding(on ? effective.funding.filter((x) => x !== k) : [...effective.funding, k])}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"}`}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-5 sm:col-span-2">
                <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={requirePhone} onChange={(e) => setRequirePhone(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />Has a phone number</label>
                <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={requireWebsite} onChange={(e) => setRequireWebsite(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />Has a website</label>
              </div>
            </div>
            <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-500">Large state-wide searches are split by city and can take up to two minutes. Each search uses Google Places API calls.</p>
              <Button type="submit" disabled={!canSubmit} loading={run.isPending}><Search className="h-4 w-4" />{run.isPending ? "Searching…" : "Search"}</Button>
            </div>
          </Card>

          {run.error && <ErrorBox error={run.error} />}
          {r && (
            <Card className="p-5">
              <div className="flex items-start gap-3">
                {r.found >= r.requested ? <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600" /> : <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-500" />}
                <div className="flex-1">
                  <h2 className="text-sm font-semibold">{r.message}</h2>
                  <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[["Requested", r.requested], ["Found", r.found], ["New leads saved", r.new], ["Already in CRM", r.duplicates]].map(([k, v]) => (
                      <div key={k as string} className="rounded-lg bg-slate-50 p-3">
                        <dt className="text-xs text-slate-500">{k}</dt>
                        <dd className="text-lg font-semibold tabular-nums">{fmtNumber(v as number)}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-xs text-slate-400">Source: Google Places · {r.locations_searched} location{r.locations_searched === 1 ? "" : "s"} searched · {r.api_calls} API calls</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Link to={`/leadfinder/leads?search=${r.search_id}`}><Button variant="secondary">View these leads <ArrowRight className="h-4 w-4" /></Button></Link>
                    {r.new > 0 && (
                      <Button onClick={() => scoreWithAi(r.lead_ids)} loading={!!scoring && scoring.done < scoring.total}>
                        <Sparkles className="h-4 w-4" />{scoring ? (scoring.done < scoring.total ? `Scoring ${scoring.done}/${scoring.total}` : "AI scoring done") : `Score ${r.new} with AI`}
                      </Button>
                    )}
                  </div>
                  {scoreError != null && <div className="mt-3"><ErrorBox error={scoreError} /></div>}
                </div>
              </div>
            </Card>
          )}
        </form>

        <aside>
          <Card>
            <CardHeader title="Recent searches" />
            {history.isLoading ? <div className="p-6"><Spinner /></div> : history.error ? <div className="p-4"><ErrorBox error={history.error} /></div> :
              !history.data?.length ? <EmptyState title="No searches yet" description="Your search history appears here." /> : (
                <ul className="divide-y divide-slate-100">
                  {history.data.map((h) => (
                    <li key={h.id}>
                      <Link to={`/leadfinder/leads?search=${h.id}`} className="block px-5 py-3 hover:bg-slate-50">
                        <div className="truncate text-sm font-medium text-slate-800">
                          {INDUSTRIES.find((i) => i.key === h.industry)?.label ?? h.business_type ?? "Search"} · {h.location}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {h.status === "running" ? "Running…" : `${fmtNumber(h.found_count)} of ${fmtNumber(h.requested_count)} found · ${fmtNumber(h.new_count)} new`} · {relative(h.created_at)}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
          </Card>
          <p className="mt-4 px-1 text-xs leading-relaxed text-slate-500">
            Results come from Google Places: business name, address, phone, website, rating and reviews. Owner names and emails are not
            invented; add them when you have a lawful source, and mark where they came from.
          </p>
        </aside>
      </div>
    </>
  );
}
