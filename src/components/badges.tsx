import { Badge } from "./ui";
import { BANDS, STATUSES } from "@/lib/constants";
import type { Band, LeadStatus } from "@/lib/types";
import { BadgeCheck, CircleDashed, Sparkles, Calculator } from "lucide-react";

export function ScoreBadge({ score, band }: { score: number | null; band: Band | null }) {
  if (score == null || !band) return <Badge className="bg-slate-50 text-slate-500 ring-slate-200">Unscored</Badge>;
  return <Badge className={BANDS[band].tone}><span className="tabular-nums font-semibold">{score}</span> {BANDS[band].label}</Badge>;
}

export function StatusBadge({ status }: { status: LeadStatus }) {
  const s = STATUSES.find((x) => x.value === status);
  return <Badge className={s?.tone ?? ""}>{s?.label ?? status}</Badge>;
}

export function KindBadge({ kind }: { kind: "verified" | "estimated" | "ai" | "unknown" }) {
  if (kind === "verified") return <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200"><BadgeCheck className="h-3 w-3" />Verified</Badge>;
  if (kind === "estimated") return <Badge className="bg-amber-50 text-amber-800 ring-amber-200"><Calculator className="h-3 w-3" />Estimate</Badge>;
  if (kind === "ai") return <Badge className="bg-violet-50 text-violet-700 ring-violet-200"><Sparkles className="h-3 w-3" />AI assessment</Badge>;
  return <Badge className="bg-slate-50 text-slate-500 ring-slate-200"><CircleDashed className="h-3 w-3" />Unknown</Badge>;
}
