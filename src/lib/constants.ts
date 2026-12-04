import type { Band, LeadStatus } from "./types";
export { INDUSTRIES, FUNDING_CATEGORIES } from "@shared/industries.ts";
export { US_STATES } from "@shared/geo.ts";

export const STATUSES: { value: LeadStatus; label: string; tone: string }[] = [
  { value: "new", label: "New", tone: "bg-slate-100 text-slate-700 ring-slate-200" },
  { value: "qualified", label: "Qualified", tone: "bg-sky-50 text-sky-700 ring-sky-200" },
  { value: "contacted", label: "Contacted", tone: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  { value: "follow_up", label: "Follow-up", tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  { value: "interested", label: "Interested", tone: "bg-violet-50 text-violet-700 ring-violet-200" },
  { value: "application_started", label: "Application Started", tone: "bg-teal-50 text-teal-700 ring-teal-200" },
  { value: "funded", label: "Funded", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  { value: "not_interested", label: "Not Interested", tone: "bg-rose-50 text-rose-700 ring-rose-200" },
];
export const statusLabel = (s: LeadStatus) => STATUSES.find((x) => x.value === s)?.label ?? s;

export const BANDS: Record<Band, { label: string; range: string; tone: string; color: string }> = {
  hot: { label: "Hot Lead", range: "80–100", tone: "bg-rose-50 text-rose-700 ring-rose-200", color: "#e11d48" },
  warm: { label: "Warm Lead", range: "60–79", tone: "bg-amber-50 text-amber-800 ring-amber-200", color: "#d97706" },
  potential: { label: "Potential Lead", range: "40–59", tone: "bg-sky-50 text-sky-700 ring-sky-200", color: "#0284c7" },
  low: { label: "Low Priority", range: "0–39", tone: "bg-slate-100 text-slate-600 ring-slate-200", color: "#64748b" },
};

export const SOURCE_LABELS: Record<string, string> = {
  google_places: "Google Places",
  manual: "Added manually",
  csv_import: "CSV import",
  fl_sunbiz: "Florida Sunbiz",
  fmcsa: "FMCSA",
  search_category: "Search category",
};

export const OUTREACH_KINDS = [
  { value: "cold_email", label: "Cold email", channel: "email" },
  { value: "follow_up_email", label: "Follow-up email", channel: "email" },
  { value: "funding_offer", label: "Funding options email", channel: "email" },
  { value: "sms", label: "SMS", channel: "sms" },
  { value: "linkedin", label: "LinkedIn message", channel: "linkedin" },
] as const;
