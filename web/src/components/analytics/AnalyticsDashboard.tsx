"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import type { SessionUser } from "@/types";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import { ensureDemoWorkspaceSeeded } from "@/lib/storage/demoSeeder";
import {
  loadUserAnalytics,
  type LearningAnalyticsReport,
} from "@/lib/analytics/metrics";
import {
  BarChart3,
  Clock,
  Flame,
  GraduationCap,
  HelpCircle,
  Target,
} from "lucide-react";

interface AnalyticsDashboardProps {
  user: SessionUser;
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = (mins / 60).toFixed(1);
  return `${hrs}h`;
}

export function AnalyticsDashboard({ user }: AnalyticsDashboardProps) {
  const { data: session } = useSession();
  const activeUser = session?.user?.id
    ? {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        role: session.user.role,
        isDemo: session.user.isDemo,
      }
    : user;
  const namespace = resolveStorageNamespace(activeUser);

  const [days, setDays] = useState<14 | 30>(14);
  const [report, setReport] = useState<LearningAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    async function load() {
      if (activeUser.isDemo) {
        await ensureDemoWorkspaceSeeded(namespace, activeUser.id);
      }
      const tz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
          : "UTC";
      const res = await loadUserAnalytics(namespace, days, tz);
      if (active) setReport(res);
    }
    load()
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeUser.id, activeUser.isDemo, days, namespace]);

  if (loading || !report) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-10 text-sm text-slate-500">
        Loading learning analytics...
      </div>
    );
  }

  const maxReviews = Math.max(1, ...report.dailySeries.map((d) => d.reviews));

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-indigo-600" />
            Learning Analytics
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            All metrics are computed strictly from your recorded IndexedDB review history.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-medium self-start">
          <button
            type="button"
            onClick={() => setDays(14)}
            className={`px-3 py-1 rounded-md ${
              days === 14 ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
            }`}
          >
            14 Days
          </button>
          <button
            type="button"
            onClick={() => setDays(30)}
            className={`px-3 py-1 rounded-md ${
              days === 30 ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
            }`}
          >
            30 Days
          </button>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <span className="text-slate-500 flex items-center justify-between">
            Daily Streak <Flame className="w-4 h-4 text-amber-500" />
          </span>
          <strong className="text-2xl text-slate-900 mt-1 block">
            {report.dailyStreak}d
          </strong>
          <span className="text-[11px] text-slate-400">
            Longest: {report.longestStreak}d
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <span className="text-slate-500 flex items-center justify-between">
            Accuracy <Target className="w-4 h-4 text-emerald-600" />
          </span>
          <strong className="text-2xl text-slate-900 mt-1 block">
            {report.overallAccuracyPercent !== null
              ? `${report.overallAccuracyPercent}%`
              : "—"}
          </strong>
          <span className="text-[11px] text-slate-400">
            Rated Hard/Good/Easy ÷ total reviews
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <span className="text-slate-500 flex items-center justify-between">
            Total Reviews <GraduationCap className="w-4 h-4 text-indigo-600" />
          </span>
          <strong className="text-2xl text-slate-900 mt-1 block">
            {report.totalReviews}
          </strong>
          <span className="text-[11px] text-slate-400">
            Across {report.totalCards} cards
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <span className="text-slate-500">Cards Due Now</span>
          <strong className="text-2xl text-indigo-700 mt-1 block">
            {report.cardsDueNow}
          </strong>
          <Link href="/study" className="text-[11px] text-indigo-600 hover:underline">
            Review queue →
          </Link>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <span className="text-slate-500 flex items-center justify-between">
            Study Time <Clock className="w-4 h-4 text-slate-500" />
          </span>
          <strong className="text-2xl text-slate-900 mt-1 block">
            {formatDuration(report.totalStudySeconds)}
          </strong>
          <span className="text-[11px] text-slate-400">Recorded session time</span>
        </div>
      </div>

      {/* Daily Activity & Accuracy Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Daily Cards Reviewed ({days}d)
          </h2>
          {report.totalReviews === 0 ? (
            <p className="text-xs text-slate-400 py-10 text-center">
              No reviews recorded yet. Complete a study session to populate daily activity.
            </p>
          ) : (
            <div className="h-44 flex items-end gap-1.5 pt-4 border-b border-slate-100 pb-2">
              {report.dailySeries.map((pt) => {
                const heightPct = Math.round((pt.reviews / maxReviews) * 100);
                return (
                  <div
                    key={pt.dateKey}
                    className="flex-1 flex flex-col items-center justify-end h-full group"
                    title={`${pt.dateKey}: ${pt.reviews} reviews (${formatDuration(
                      pt.studySeconds
                    )})`}
                  >
                    <div
                      className={`w-full rounded-t transition-all ${
                        pt.reviews > 0 ? "bg-indigo-600 hover:bg-indigo-700" : "bg-slate-100"
                      }`}
                      style={{ height: `${Math.max(4, heightPct)}%` }}
                    />
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>{report.dailySeries[0]?.dateKey}</span>
            <span>{report.dailySeries[report.dailySeries.length - 1]?.dateKey}</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Daily Accuracy Over Time ({days}d)
          </h2>
          {report.totalReviews === 0 ? (
            <p className="text-xs text-slate-400 py-10 text-center">
              Accuracy appears only on days with actual reviews (no interpolated data).
            </p>
          ) : (
            <div className="h-44 flex items-end gap-1.5 pt-4 border-b border-slate-100 pb-2">
              {report.dailySeries.map((pt) => (
                <div
                  key={pt.dateKey}
                  className="flex-1 flex flex-col items-center justify-end h-full"
                  title={
                    pt.accuracyPercent !== null
                      ? `${pt.dateKey}: ${pt.accuracyPercent}% (${pt.correct}/${pt.reviews})`
                      : `${pt.dateKey}: No reviews`
                  }
                >
                  {pt.accuracyPercent !== null ? (
                    <div
                      className="w-full rounded-t bg-emerald-500"
                      style={{ height: `${Math.max(8, pt.accuracyPercent)}%` }}
                    />
                  ) : (
                    <div className="w-full h-1 bg-slate-100 rounded" />
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>{report.dailySeries[0]?.dateKey}</span>
            <span>{report.dailySeries[report.dailySeries.length - 1]?.dateKey}</span>
          </div>
        </div>
      </div>

      {/* FSRS Review State Progress */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-slate-900">
          FSRS Memory State Breakdown
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-slate-500 block">New (Unseen)</span>
            <strong className="text-lg text-slate-900">
              {report.stateBreakdown.newCards}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-100">
            <span className="text-indigo-700 block">Learning</span>
            <strong className="text-lg text-indigo-900">
              {report.stateBreakdown.learningCards}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-100">
            <span className="text-emerald-700 block">Review (Long-Term)</span>
            <strong className="text-lg text-emerald-900">
              {report.stateBreakdown.reviewCards}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-amber-50/50 border border-amber-100">
            <span className="text-amber-800 block">Relearning (Lapses)</span>
            <strong className="text-lg text-amber-900">
              {report.stateBreakdown.relearningCards}
            </strong>
          </div>
        </div>
      </div>

      {/* Per-Deck Estimated Mastery */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            Estimated Deck Mastery
            <HelpCircle
              className="w-3.5 h-3.5 text-slate-400"
              aria-label="Estimated from FSRS stability (>=14 days in Review state) and mastery markers"
            />
          </h2>
          <span className="text-[11px] text-slate-400">
            Estimated from FSRS stability (≥14d = mature)
          </span>
        </div>

        {report.deckSummaries.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            No flashcard decks created yet.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {report.deckSummaries.map((d) => (
              <div
                key={d.deckId}
                className="p-3.5 rounded-xl border border-slate-200 flex flex-col gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-slate-900">{d.title}</strong>
                  <span className="text-slate-500">
                    {d.totalCards} cards • {d.dueCards} due • {d.totalReviews} reviews •{" "}
                    {d.accuracyPercent !== null ? `${d.accuracyPercent}% acc` : "No reviews yet"}
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 rounded-full"
                    style={{ width: `${d.estimatedMasteryPercent}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>
                    Mature: {d.matureCount} • Learning: {d.learningCount} • New: {d.newCount}
                  </span>
                  <strong className="text-indigo-700">
                    Est. {d.estimatedMasteryPercent}%
                  </strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
