import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { TrendingUp } from "lucide-react";
import { supabase, configMissing } from "@/lib/supabase";
import { useAuth } from "@/auth/AuthProvider";
import { Button, Input, Label, ErrorBox } from "@/components/ui";

export default function Login() {
  const { session } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "reset">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (session) return <Navigate to={(location.state as { from?: string } | null)?.from ?? "/leadfinder"} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    if (mode === "password") {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) setError(error.message === "Invalid login credentials" ? "Email or password is incorrect." : error.message);
    } else {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
      if (error) setError(error.message); else setNotice("If that email is on the team, a reset link is on its way.");
    }
    setBusy(false);
  }

  return (
    <div className="grid min-h-full place-items-center bg-gradient-to-b from-slate-50 to-brand-50 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-white"><TrendingUp className="h-5 w-5" /></span>
          <span className="text-lg font-semibold text-ink">LeadFinder</span>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h1 className="text-base font-semibold">{mode === "password" ? "Sign in" : "Reset password"}</h1>
            <p className="mt-1 text-sm text-slate-500">Team access only.</p>
          </div>
          {configMissing && <ErrorBox error="This app isn't connected to Supabase yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY." />}
          {error && <ErrorBox error={error} />}
          {notice && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
          <div>
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          {mode === "password" && (
            <div>
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          <Button type="submit" className="w-full" loading={busy}>{mode === "password" ? "Sign in" : "Send reset link"}</Button>
          <button type="button" className="block w-full text-center text-xs font-medium text-brand-600 hover:underline"
            onClick={() => { setMode(mode === "password" ? "reset" : "password"); setError(null); setNotice(null); }}>
            {mode === "password" ? "Forgot password?" : "Back to sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
