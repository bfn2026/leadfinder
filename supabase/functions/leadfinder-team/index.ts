// POST /leadfinder-team (admins only)
// { action: "invite", email, role }   sends a Supabase invite email and adds the person to the team
// { action: "set_role", user_id, role }
// { action: "remove", user_id }
import { z } from "npm:zod@4.1.12";
import { handle, json, readJson, HttpError } from "../_shared/http.ts";
import { requireMember, rateLimit, audit } from "../_shared/auth.ts";

const Role = z.enum(["admin", "manager", "viewer"]);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), email: z.email().max(254), role: Role }),
  z.object({ action: z.literal("set_role"), user_id: z.uuid(), role: Role }),
  z.object({ action: z.literal("remove"), user_id: z.uuid() }),
]);

Deno.serve(handle(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "Use POST");
  const { db, userId } = await requireMember(req, "admin");
  await rateLimit(db, `team:${userId}`, 30, 3600);
  const parsed = Body.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, "Invalid request", parsed.error.issues);
  const b = parsed.data;

  if (b.action === "invite") {
    const email = b.email.toLowerCase();
    const redirectTo = Deno.env.get("LEADFINDER_APP_URL") ? `${Deno.env.get("LEADFINDER_APP_URL")}/reset-password` : undefined;
    let invitedId: string | null = null;
    const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo });
    if (error) {
      // Already registered: look the user up instead.
      const { data: list } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
      invitedId = list?.users.find((u) => u.email?.toLowerCase() === email)?.id ?? null;
      if (!invitedId) throw new HttpError(400, `Could not invite ${email}: ${error.message}`);
    } else {
      invitedId = data.user.id;
    }
    const { error: tErr } = await db.from("lf_team_members").upsert({ user_id: invitedId, email, role: b.role, created_by: userId }, { onConflict: "user_id" });
    if (tErr) throw new HttpError(500, "Could not add team member", tErr.message);
    await audit(db, userId, "team.invite", "lf_team_members", invitedId, { role: b.role });
    return json(req, { ok: true, user_id: invitedId });
  }

  if (b.user_id === userId) throw new HttpError(400, "You cannot change or remove your own access");

  if (b.action === "set_role") {
    await db.from("lf_team_members").update({ role: b.role }).eq("user_id", b.user_id);
    await audit(db, userId, "team.set_role", "lf_team_members", b.user_id, { role: b.role });
    return json(req, { ok: true });
  }

  await db.from("lf_team_members").delete().eq("user_id", b.user_id);
  await audit(db, userId, "team.remove", "lf_team_members", b.user_id, {});
  return json(req, { ok: true });
}));
