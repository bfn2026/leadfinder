import { NavLink, Outlet, Link } from "react-router-dom";
import { useState } from "react";
import clsx from "clsx";
import { LayoutDashboard, Search, Users, Send, Settings, LogOut, Menu, X, TrendingUp } from "lucide-react";
import { useAuth } from "@/auth/AuthProvider";

const NAV = [
  { to: "/leadfinder", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/leadfinder/search", label: "Find leads", icon: Search },
  { to: "/leadfinder/leads", label: "Leads", icon: Users },
  { to: "/leadfinder/outreach", label: "Outreach", icon: Send },
  { to: "/leadfinder/settings", label: "Settings", icon: Settings },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { session, role, signOut } = useAuth();
  return (
    <div className="flex h-full flex-col bg-ink text-slate-300">
      <Link to="/leadfinder" className="flex items-center gap-2.5 px-5 py-5" onClick={onNavigate}>
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600 text-white"><TrendingUp className="h-4 w-4" /></span>
        <span className="leading-tight">
          <span className="block text-sm font-semibold text-white">LeadFinder</span>
          <span className="block text-[11px] text-slate-400">Business Funding Now</span>
        </span>
      </Link>
      <nav className="flex-1 space-y-0.5 px-3" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} onClick={onNavigate}
            className={({ isActive }) => clsx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              isActive ? "bg-white/10 text-white" : "hover:bg-white/5 hover:text-white")}>
            <Icon className="h-4 w-4" />{label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-white/10 px-5 py-4">
        <p className="truncate text-xs text-slate-400" title={session?.user.email ?? ""}>{session?.user.email}</p>
        <p className="text-[11px] uppercase tracking-wide text-slate-500">{role}</p>
        <button onClick={signOut} className="mt-3 flex items-center gap-2 text-xs font-medium text-slate-300 hover:text-white"><LogOut className="h-3.5 w-3.5" />Sign out</button>
      </div>
    </div>
  );
}

export function Layout() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-full">
      <aside className="fixed inset-y-0 left-0 hidden w-60 lg:block"><Sidebar /></aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64"><Sidebar onNavigate={() => setOpen(false)} /></div>
          <button className="absolute right-3 top-3 rounded-md bg-white/10 p-2 text-white" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-5 w-5" /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-md p-1.5 text-slate-700 hover:bg-slate-100" aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <span className="text-sm font-semibold">LeadFinder</span>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><Outlet /></main>
      </div>
    </div>
  );
}
