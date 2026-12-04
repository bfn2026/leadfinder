import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import type { TeamRole } from "@/lib/types";

interface AuthState {
  session: Session | null;
  role: TeamRole | null;
  loading: boolean;
  canWrite: boolean;
  isAdmin: boolean;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<TeamRole | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadRole() {
      if (!session) { setRole(null); setLoading(false); return; }
      setLoading(true);
      const { data } = await supabase.from("lf_team_members").select("role").eq("user_id", session.user.id).maybeSingle();
      if (!cancelled) { setRole((data?.role as TeamRole) ?? null); setLoading(false); }
    }
    loadRole();
    return () => { cancelled = true; };
  }, [session?.user.id]);

  const value: AuthState = {
    session, role, loading,
    canWrite: role === "admin" || role === "manager",
    isAdmin: role === "admin",
    signOut: async () => { await supabase.auth.signOut(); },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used inside AuthProvider");
  return v;
}
