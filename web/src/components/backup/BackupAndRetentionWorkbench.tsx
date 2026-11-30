"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import type {
  ArchivedExportRecord,
  SessionUser,
  SourceReference,
  TemporaryExtraction,
} from "@/types";
import { openUserDatabase } from "@/lib/storage/indexeddb";
import { resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  listArchivedExports,
  protectExtraction,
  reconfirmProtectedExtraction,
  runStorageLifecycleSweep,
} from "@/lib/retention/lifecycle";
import {
  exportFullLearningBackupZip,
  validateAndRestoreBackupZip,
} from "@/lib/backup/zipBackup";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  Mail,
  RefreshCw,
  Shield,
  Upload,
} from "lucide-react";

interface BackupAndRetentionWorkbenchProps {
  user: SessionUser;
}

export function BackupAndRetentionWorkbench({
  user,
}: BackupAndRetentionWorkbenchProps) {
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

  const [extractions, setExtractions] = useState<TemporaryExtraction[]>([]);
  const [sources, setSources] = useState<Map<string, SourceReference>>(new Map());
  const [archives, setArchives] = useState<ArchivedExportRecord[]>([]);
  const [includeRetained, setIncludeRetained] = useState(true);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    const db = await openUserDatabase(namespace);
    const [exts, srcs, archs] = await Promise.all([
      db.getAll("tempExtractions"),
      db.getAll("sources"),
      listArchivedExports(namespace),
    ]);
    setExtractions(exts.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    setSources(new Map(srcs.map((s) => [s.id, s])));
    setArchives(archs);
  }, [namespace]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const syncRetentionServer = async (item: TemporaryExtraction) => {
    const src = sources.get(item.sourceRefId);
    if (
      item.retentionStatus !== "protected" &&
      item.retentionStatus !== "grace_period" &&
      item.retentionStatus !== "archived" &&
      item.retentionStatus !== "retained"
    ) {
      return;
    }
    await fetch("/api/retention/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        itemId: item.id,
        itemTitle: src?.title || "Protected Source",
        status: item.retentionStatus,
        lastConfirmedAt: item.lastConfirmedAt ?? null,
        reconfirmDueAt: item.reconfirmDueAt ?? null,
        graceEndsAt: item.graceEndsAt ?? null,
      }),
    }).catch(() => {});
  };

  const handleProtectOrReconfirm = async (
    item: TemporaryExtraction,
    isReconfirm: boolean
  ) => {
    setError(null);
    setNotice(null);
    const updated = isReconfirm
      ? await reconfirmProtectedExtraction(namespace, item.id)
      : await protectExtraction(namespace, item.id);
    await syncRetentionServer(updated);
    await refreshAll();
    setNotice(
      `Protection confirmed until ${new Date(
        updated.reconfirmDueAt!
      ).toLocaleDateString()} (+7-day grace until ${new Date(
        updated.graceEndsAt!
      ).toLocaleDateString()}).`
    );
  };

  const handleSendReminder = async (item: TemporaryExtraction) => {
    setError(null);
    setNotice(null);
    const src = sources.get(item.sourceRefId);
    const res = await fetch("/api/retention/remind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        itemId: item.id,
        itemTitle: src?.title || "Protected Source",
        reconfirmDueAt: item.reconfirmDueAt || new Date().toISOString(),
        graceEndsAt: item.graceEndsAt || new Date().toISOString(),
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.delivered) {
      setError(data.reason || "Email delivery could not be confirmed.");
    } else {
      setNotice(`Reminder email sent via ${data.provider} to ${activeUser.email}.`);
    }
  };

  const handleRunSweep = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const report = await runStorageLifecycleSweep(namespace, activeUser.id);
      await refreshAll();
      setNotice(
        `Lifecycle sweep complete: ${report.purged24hCount} expired 24h item(s) purged, ${report.cleaned30dInactiveCount} inactive (>30d) temporary item(s) cleaned, ${report.enteredGraceIds.length} entered 7-day grace period, ${report.archivedIds.length} verified & archived to ZIP.`
      );
      if (report.archiveErrors.length > 0) {
        setError(
          `Archiving errors (original data preserved): ${report.archiveErrors
            .map((e) => e.error)
            .join("; ")}`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportBackup = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await exportFullLearningBackupZip(namespace, activeUser.id, {
        includeRetainedSourceText: includeRetained,
      });
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = result.filename;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(
        `Exported verified ZIP backup (${result.manifest.counts.decks} decks, ${result.manifest.counts.cards} cards, ${result.manifest.counts.pages} notes). SHA-256: ${result.checksumSha256.slice(
          0,
          16
        )}...`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backup export failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleImportBackup = async (file: File | undefined) => {
    if (!file) return;
    if (
      restoreMode === "replace" &&
      !window.confirm(
        "Replace mode overwrites all existing local folders, notes, decks, cards, and study history on this browser with the backup archive. Continue?"
      )
    ) {
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const buf = await file.arrayBuffer();
      const result = await validateAndRestoreBackupZip(
        namespace,
        activeUser.id,
        buf,
        restoreMode
      );
      await refreshAll();
      setNotice(
        `Restored backup (${restoreMode}): ${result.restoredCounts.folders} folders, ${result.restoredCounts.pages} notes, ${result.restoredCounts.decks} decks, ${result.restoredCounts.cards} cards, ${result.restoredCounts.reviewLogs} review logs.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backup import failed.");
    } finally {
      setBusy(false);
    }
  };

  const downloadArchiveBlob = (arch: ArchivedExportRecord) => {
    const url = URL.createObjectURL(arch.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = arch.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Storage Retention &amp; ZIP Backups
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage temporary extraction lifecycles, 30-day protected source reconfirmation, and
            full local-first ZIP backups.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleRunSweep()}
          className="px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
          Run Retention Check Now
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {/* Full ZIP Backup & Restore */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Export Complete Learning Backup (.zip)
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Includes folders, pages, notes, summaries, decks, flashcards, source references, FSRS
            review history, learning stats, and a versioned <code>manifest.json</code>.
          </p>
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeRetained}
              onChange={(e) => setIncludeRetained(e.target.checked)}
              className="accent-indigo-600"
            />
            Include explicitly retained/protected source text
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportBackup()}
            className="mt-auto py-2.5 px-4 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download Full Backup ZIP
          </button>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Restore from Backup ZIP
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Validates archive manifest, rejects unsafe entry paths and oversized archives, and
            re-scopes records strictly to your active account.
          </p>
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="restoreMode"
                checked={restoreMode === "merge"}
                onChange={() => setRestoreMode("merge")}
                className="accent-indigo-600"
              />
              Merge with existing data
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                name="restoreMode"
                checked={restoreMode === "replace"}
                onChange={() => setRestoreMode("replace")}
                className="accent-indigo-600"
              />
              Replace local store
            </label>
          </div>
          <label className="mt-auto py-2.5 px-4 rounded-xl text-xs font-medium border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer text-center">
            <input
              type="file"
              accept=".zip"
              disabled={busy}
              onChange={(e) => void handleImportBackup(e.target.files?.[0])}
              className="hidden"
            />
            Select Backup .zip to Validate &amp; Restore
          </label>
        </div>
      </div>

      {/* Protected & Temporary Source Lifecycle Table */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Source Extraction Retention &amp; Protection Status
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">
            Notes, decks &amp; review history are never auto-deleted.
          </span>
        </div>

        {extractions.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">
            No temporary, retained, or protected source extractions stored.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {extractions.map((item) => {
              const src = sources.get(item.sourceRefId);
              const isArchived = item.retentionStatus === "archived";
              const isGrace = item.retentionStatus === "grace_period";
              const isProtected = item.retentionStatus === "protected";

              return (
                <div
                  key={item.id}
                  className="p-4 rounded-xl border border-slate-200 bg-slate-50/40 flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div className="text-xs flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <strong className="text-slate-900">
                        {src?.title || item.id}
                      </strong>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          isArchived
                            ? "bg-slate-200 text-slate-700"
                            : isGrace
                              ? "bg-red-100 text-red-800"
                              : isProtected
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {item.retentionStatus}
                      </span>
                    </div>

                    {item.retentionStatus === "ephemeral_24h" && (
                      <span className="text-slate-500">
                        Expires at {new Date(item.expiresAt).toLocaleString()} (24h policy)
                      </span>
                    )}
                    {item.retentionStatus === "retained" && (
                      <span className="text-slate-500">
                        Retained temporary text (auto-cleaned if unused for &gt;30 days unless
                        protected).
                      </span>
                    )}
                    {(isProtected || isGrace) && item.reconfirmDueAt && item.graceEndsAt && (
                      <span className="text-slate-600">
                        Reconfirm by{" "}
                        <strong>
                          {new Date(item.reconfirmDueAt).toLocaleDateString()}
                        </strong>{" "}
                        • 7-day grace ends{" "}
                        <strong>
                          {new Date(item.graceEndsAt).toLocaleDateString()}
                        </strong>{" "}
                        (afterwards archived to ZIP and deactivated in-app).
                      </span>
                    )}
                    {isArchived && (
                      <span className="text-slate-600">
                        Archived and unavailable in-app. Download the verified ZIP below and
                        re-import supported content to use it again.
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                    {!isArchived && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleProtectOrReconfirm(
                            item,
                            isProtected || isGrace
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 font-medium"
                      >
                        {isProtected || isGrace
                          ? "Reconfirm (+30d)"
                          : "Protect (+30d)"}
                      </button>
                    )}

                    {(isProtected || isGrace) && (
                      <button
                        type="button"
                        onClick={() => void handleSendReminder(item)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Send Reminder
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Preserved Verified ZIP Archives */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-3">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Archive className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Preserved ZIP Archives ({archives.length})
          </h2>
        </div>

        {archives.length === 0 ? (
          <p className="text-xs text-slate-400">
            No auto-archived protected items yet.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {archives.map((arch) => (
              <div
                key={arch.id}
                className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs"
              >
                <div>
                  <strong className="text-slate-900 block">{arch.title}</strong>
                  <span className="text-slate-500">
                    {arch.filename} • {(arch.sizeBytes / 1024).toFixed(1)} KB • Verified:{" "}
                    {arch.verified ? "Yes" : "No"} • SHA-256:{" "}
                    <code>{arch.checksumSha256.slice(0, 12)}...</code>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => downloadArchiveBlob(arch)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Download ZIP
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
