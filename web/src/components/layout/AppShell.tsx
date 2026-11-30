"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import {
  Sparkles,
  FolderKanban,
  Upload,
  GraduationCap,
  BarChart3,
  Globe,
  Archive,
  Settings,
  LogIn,
  LogOut,
  Menu,
  X,
  ShieldCheck,
  FlaskConical,
  RotateCcw,
} from "lucide-react";
import { closeAllUserDatabases } from "@/lib/storage/indexeddb";
import { resetDemoWorkspace } from "@/lib/storage/demoSeeder";
import { DEMO_NAMESPACE } from "@/lib/storage/namespace";

const NAV_ITEMS = [
  { href: "/", label: "Quick Studio", icon: Sparkles, protected: false },
  { href: "/workspace", label: "Workspace", icon: FolderKanban, protected: true },
  { href: "/ingest", label: "Ingest", icon: Upload, protected: true },
  { href: "/generate", label: "AI Generate", icon: Sparkles, protected: true },
  { href: "/study", label: "Study", icon: GraduationCap, protected: true },
  { href: "/analytics", label: "Analytics", icon: BarChart3, protected: true },
  { href: "/backup", label: "Backup", icon: Archive, protected: true },
  { href: "/community", label: "Community", icon: Globe, protected: false },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);

  const handleSignOut = async () => {
    await closeAllUserDatabases();
    await signOut({ callbackUrl: "/login" });
  };

  const handleResetDemo = async () => {
    if (!session?.user?.id || !session.user.isDemo || resettingDemo) return;
    if (
      !window.confirm(
        "Reset the Demo Sandbox workspace back to its initial sample notes, deck, and flashcards?"
      )
    ) {
      return;
    }
    setResettingDemo(true);
    try {
      await resetDemoWorkspace(DEMO_NAMESPACE, session.user.id);
      window.location.reload();
    } finally {
      setResettingDemo(false);
    }
  };

  const isAuthPage =
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/forgot-password" ||
    pathname === "/reset-password";

  return (
    <div className="min-h-screen flex flex-col">
      {/* Demo Environment Banner */}
      {session?.user?.isDemo && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>Demo Sandbox Environment:</strong> Data is stored locally in an isolated{" "}
                <code>demo_sandbox</code> browser store and never touches real user accounts.
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleResetDemo}
                disabled={resettingDemo}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 bg-white/80 hover:bg-white font-medium text-amber-900 disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                {resettingDemo ? "Resetting..." : "Reset Demo Data"}
              </button>
              <Link
                href="/register"
                className="font-semibold text-amber-900 underline hover:text-amber-700"
              >
                Create personal account
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Top Navigation */}
      <nav className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2 shrink-0">
              <span className="p-1.5 bg-indigo-600 text-white rounded-lg shadow-xs">
                <Sparkles className="w-4 h-4" />
              </span>
              <span className="font-bold text-slate-900 tracking-tight text-sm sm:text-base">
                Flashcard AI
              </span>
              <span className="hidden xl:inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ShieldCheck className="w-3 h-3" /> Local-First
              </span>
            </Link>

            <div className="hidden lg:flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      active
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {status === "loading" ? (
              <span className="text-xs text-slate-400 px-2">Loading...</span>
            ) : session?.user ? (
              <>
                <Link
                  href="/settings"
                  className={`hidden sm:flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    pathname === "/settings"
                      ? "bg-indigo-50 border-indigo-200 text-indigo-700"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span className="max-w-[140px] truncate">{session.user.name}</span>
                </Link>
                <button
                  onClick={handleSignOut}
                  className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-red-600 hover:bg-red-50 border border-slate-200 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </>
            ) : (
              !isAuthPage && (
                <div className="hidden sm:flex items-center gap-2">
                  <Link
                    href="/login"
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Sign in
                  </Link>
                  <Link
                    href="/register"
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700"
                  >
                    Get Started
                  </Link>
                </div>
              )
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-2 ${
                    active
                      ? "bg-indigo-50 text-indigo-700"
                      : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </Link>
              );
            })}
            <div className="pt-2 mt-2 border-t border-slate-100 flex flex-col gap-1">
              {session?.user ? (
                <>
                  <Link
                    href="/settings"
                    onClick={() => setMobileOpen(false)}
                    className="px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  >
                    <Settings className="w-4 h-4" />
                    Settings ({session.user.name})
                  </Link>
                  <button
                    onClick={handleSignOut}
                    className="px-3 py-2 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 flex items-center gap-2 text-left"
                  >
                    <LogOut className="w-4 h-4" />
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    onClick={() => setMobileOpen(false)}
                    className="px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/register"
                    onClick={() => setMobileOpen(false)}
                    className="px-3 py-2 rounded-lg text-sm font-medium bg-indigo-600 text-white text-center"
                  >
                    Create Account
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </nav>

      <main className="flex-1">{children}</main>
    </div>
  );
}
