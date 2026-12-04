// Verifies the caller's Supabase session and LeadFinder team role.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { HttpError, requireEnv } from "./http.ts";

export type TeamRole = "admin" | "manager" | "viewer";
const RANK: Record<TeamRole, number> = { viewer: 1, manager: 2, admin: 3 };

export function serviceClient(): SupabaseClient {
  return createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface Caller {
  userId: string;
  email: string | null;
  role: TeamRole;
  db: SupabaseClient; // service-role client; every write is attributed to userId explicitly
}

export async function requireMember(req: Request, minRole: TeamRole = "viewer"): Promise<Caller> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Sign in required");

  const db = serviceClient();
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Session expired. Sign in again.");

  const { data: member, error: mErr } = await db
    .from("lf_team_members")
    .select("role")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (mErr) throw new HttpError(500, "Could not check permissions");
  if (!member) throw new HttpError(403, "Your account is not on the LeadFinder team");
  const role = member.role as TeamRole;
  if (RANK[role] < RANK[minRole]) throw new HttpError(403, `This action needs the ${minRole} role`);

  return { userId: data.user.id, email: data.user.email ?? null, role, db };
}

export async function audit(
  db: SupabaseClient,
  actorId: string | null,
  action: string,
  entity: string,
  entityId: string | null,
  meta: Record<string, unknown> = {},
) {
  const { error } = await db.from("lf_audit_log").insert({ actor_id: actorId, action, entity, entity_id: entityId, meta });
  if (error) console.error("audit insert failed", error.message);
}

export async function rateLimit(db: SupabaseClient, key: string, limit: number, windowSeconds: number) {
  const { data, error } = await db.rpc("lf_rate_limit_hit", { _key: key, _limit: limit, _window_seconds: windowSeconds });
  if (error) {
    console.error("rate limit check failed", error.message);
    throw new HttpError(503, "Rate limiter unavailable. Try again shortly.");
  }
  if (data === false) throw new HttpError(429, "Too many requests. Wait a minute and try again.");
}
