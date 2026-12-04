import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "./AuthProvider";
import { FullPageSpinner } from "@/components/ui";
import { ShieldAlert } from "lucide-react";

export function RequireTeam({ children }: { children: ReactNode }) {
  const { session, role, loading, signOut } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!role) {
    return (
      <div className="grid min-h-full place-items-center p-6">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-amber-500" />
          <h1 className="text-lg font-semibold">No access yet</h1>
          <p className="mt-2 text-sm text-slate-600">
            You're signed in as {session.user.email}, but this account isn't on the LeadFinder team. Ask an administrator to add you.
          </p>
          <button onClick={signOut} className="mt-5 text-sm font-medium text-brand-600 hover:underline">Sign out</button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
