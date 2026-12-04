import type { Lead } from "./types";
import { statusLabel, BANDS, SOURCE_LABELS } from "./constants";

export const EXPORT_COLUMNS: { header: string; value: (l: Lead) => string | number | null }[] = [
  { header: "Business name", value: (l) => l.business_name },
  { header: "Industry", value: (l) => l.industry },
  { header: "Address", value: (l) => l.address_line },
  { header: "City", value: (l) => l.city },
  { header: "State", value: (l) => l.state },
  { header: "ZIP", value: (l) => l.zip },
  { header: "Phone", value: (l) => l.phone },
  { header: "Email", value: (l) => l.email },
  { header: "Website", value: (l) => l.website },
  { header: "Contact name", value: (l) => l.contact_name },
  { header: "Lead score", value: (l) => l.score },
  { header: "Score band", value: (l) => (l.score_band ? BANDS[l.score_band].label : null) },
  { header: "Funding potential", value: (l) => l.funding_potential },
  { header: "Status", value: (l) => statusLabel(l.status) },
  { header: "Source", value: (l) => SOURCE_LABELS[l.primary_source] ?? l.primary_source },
  { header: "Verification", value: (l) => l.verification_status },
  { header: "Google rating", value: (l) => l.rating },
  { header: "Google reviews", value: (l) => l.review_count },
  { header: "Discovered", value: (l) => l.discovered_at?.slice(0, 10) ?? null },
  { header: "Next follow-up", value: (l) => l.next_follow_up_at?.slice(0, 10) ?? null },
];

/** RFC 4180 CSV. Cells starting with = + - @ are prefixed with ' to stop spreadsheet formula injection. */
export function toCsv(leads: Lead[]): string {
  const esc = (v: string | number | null) => {
    if (v == null) return "";
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [EXPORT_COLUMNS.map((c) => esc(c.header)).join(",")];
  for (const l of leads) lines.push(EXPORT_COLUMNS.map((c) => esc(c.value(l))).join(","));
  return lines.join("\r\n");
}

export function download(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportXlsx(leads: Lead[], filename: string) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const header = EXPORT_COLUMNS.map((c) => ({ value: c.header, fontWeight: "bold" as const }));
  const rows = leads.map((l) => EXPORT_COLUMNS.map((c) => {
    const v = c.value(l);
    return v == null ? null : typeof v === "number" ? { type: Number, value: v } : { type: String, value: v };
  }));
  await writeXlsxFile([header, ...rows]).toFile(filename);
}
