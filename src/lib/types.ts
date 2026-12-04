export type LeadStatus =
  | "new" | "qualified" | "contacted" | "follow_up" | "interested"
  | "application_started" | "funded" | "not_interested";

export type Band = "hot" | "warm" | "potential" | "low";
export type TeamRole = "admin" | "manager" | "viewer";

export interface Lead {
  id: string;
  business_name: string;
  industry: string | null;
  business_type: string | null;
  categories: string[];
  address_line: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  phone_e164: string | null;
  email: string | null;
  website: string | null;
  website_domain: string | null;
  contact_name: string | null;
  contact_title: string | null;
  contact_source: string | null;
  social_links: Record<string, string>;
  employee_estimate: string | null;
  years_in_business: number | null;
  revenue_estimate: string | null;
  rating: number | null;
  review_count: number | null;
  business_status: string | null;
  funding_categories: string[];
  funding_potential: string | null;
  score: number | null;
  score_band: Band | null;
  status: LeadStatus;
  verification_status: "unverified" | "partial" | "verified";
  primary_source: string;
  google_place_id: string | null;
  discovered_at: string;
  last_contacted_at: string | null;
  next_follow_up_at: string | null;
  converted_at: string | null;
  updated_at: string;
}

export interface ScoreFactor { key: string; label: string; points: number; max: number; basis: "verified" | "estimated" | "unknown"; detail: string }

export interface ScoreRow {
  id: string; score: number; band: Band; rules_score: number; ai_adjustment: number;
  factors: ScoreFactor[]; ai_summary: string | null; ai_signals: { likely_needs: string[]; concerns: string[] } | null;
  model: string | null; created_at: string;
}

export interface Fact { id: string; field: string; value: unknown; kind: "verified" | "estimated" | "ai"; source: string; confidence: number | null; observed_at: string }
export interface Note { id: string; body: string; author_id: string | null; created_at: string }
export interface FollowUp { id: string; due_at: string; channel: string | null; note: string | null; done_at: string | null }
export interface Activity { id: string; type: string; summary: string; created_at: string }
export interface Outreach {
  id: string; lead_id: string; channel: "email" | "sms" | "linkedin" | "call"; kind: string; to_address: string | null;
  subject: string | null; body: string; status: "draft" | "approved" | "rejected" | "sending" | "sent" | "failed" | "blocked";
  error: string | null; created_at: string; approved_at: string | null; sent_at: string | null;
  lead?: Pick<Lead, "id" | "business_name" | "city" | "state" | "email" | "phone">;
}

export interface DashboardStats {
  total: number; new: number; qualified: number; high_intent: number; contacted: number; converted: number;
  conversion_rate: number; by_source: Record<string, number>; by_status: Record<string, number>;
  by_band: Record<string, number>; by_industry: Record<string, number>; by_week: { week: string; count: number }[];
  follow_ups_due: number; outreach_pending: number;
}

export interface SearchResult {
  search_id: string; requested: number; found: number; new: number; duplicates: number; api_calls: number;
  locations_searched: number; status: "completed" | "partial" | "failed"; message: string; lead_ids: string[];
}
