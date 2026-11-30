"use client";

import React, { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import type { LocalEnginePreference, UserProfile } from "@/types";
import {
  getStorageQuotaEstimate,
  resetUserDatabase,
  type StorageEstimateInfo,
} from "@/lib/storage/indexeddb";
import { resetDemoWorkspace } from "@/lib/storage/demoSeeder";
import { DEMO_NAMESPACE, resolveStorageNamespace } from "@/lib/storage/namespace";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  HardDrive,
  KeyRound,
  RotateCcw,
  Save,
  Trash2,
  User,
} from "lucide-react";

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "Unavailable";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function SettingsPage() {
  const { data: session } = useSession();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [name, setName] = useState("");
  const [preferredEngine, setPreferredEngine] =
    useState<LocalEnginePreference>("local-qwen");
  const [preferredOllamaModel, setPreferredOllamaModel] = useState("qwen2.5:3b");
  const [preferredLoraAdapter, setPreferredLoraAdapter] = useState("base");
  const [dailyStudyGoal, setDailyStudyGoal] = useState(20);
  const [timezone, setTimezone] = useState("UTC");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [storageInfo, setStorageInfo] = useState<StorageEstimateInfo | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [profRes, est] = await Promise.all([
          fetch("/api/profile"),
          getStorageQuotaEstimate(),
        ]);
        if (!active) return;
        setStorageInfo(est);
        if (profRes.ok) {
          const data = await profRes.json();
          const p: UserProfile = data.profile;
          setProfile(p);
          setName(p.name);
          setPreferredEngine(p.preferences.preferredEngine);
          setPreferredOllamaModel(p.preferences.preferredOllamaModel);
          setPreferredLoraAdapter(p.preferences.preferredLoraAdapter);
          setDailyStudyGoal(p.preferences.dailyStudyGoal);
          setTimezone(p.preferences.timezone);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          preferences: {
            preferredEngine,
            preferredOllamaModel,
            preferredLoraAdapter,
            dailyStudyGoal: Number(dailyStudyGoal),
            timezone,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: data.error || "Failed to save settings." });
      } else {
        setProfile(data.profile);
        setMessage({ type: "success", text: "Profile and local AI preferences saved." });
      }
    } catch {
      setMessage({ type: "error", text: "Unable to save settings." });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passwordChange: {
            currentPassword: profile?.hasPassword ? currentPassword : null,
            newPassword,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: data.error || "Password change failed." });
      } else {
        setCurrentPassword("");
        setNewPassword("");
        setProfile(data.profile);
        setMessage({ type: "success", text: "Password updated successfully." });
      }
    } catch {
      setMessage({ type: "error", text: "Unable to update password." });
    } finally {
      setSaving(false);
    }
  };

  const handleClearLocalData = async () => {
    if (!session?.user?.id) return;
    const confirmed = window.confirm(
      "This permanently deletes your local IndexedDB workspace, decks, notes, and study history on this browser. Export a ZIP backup first if you want to keep your data. Continue?"
    );
    if (!confirmed) return;

    const ns = resolveStorageNamespace({
      id: session.user.id,
      role: session.user.role,
      isDemo: session.user.isDemo,
    });
    await resetUserDatabase(ns);
    const est = await getStorageQuotaEstimate();
    setStorageInfo(est);
    setMessage({
      type: "success",
      text: `Cleared local browser database (${ns}).`,
    });
  };

  const handleResetDemo = async () => {
    if (!session?.user?.id || !session.user.isDemo) return;
    const confirmed = window.confirm(
      "Reset the Demo Sandbox database back to its initial sample notes, deck, and flashcards?"
    );
    if (!confirmed) return;

    await resetDemoWorkspace(DEMO_NAMESPACE, session.user.id);
    const est = await getStorageQuotaEstimate();
    setStorageInfo(est);
    setMessage({
      type: "success",
      text: "Reset Demo Sandbox workspace back to initial sample state.",
    });
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-10 text-sm text-slate-500">
        Loading account settings...
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Account & Local Platform Settings</h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage your identity profile, local-only AI preferences, and browser storage boundaries.
        </p>
      </div>

      {session?.user?.isDemo && (
        <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
          <strong>Demo Sandbox Mode:</strong> Server profile/credential edits, password resets, and
          community moderation are disabled. Local demo workspace data is isolated inside{" "}
          <code>demo_sandbox</code> and can be reset below.
        </div>
      )}

      {message && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
            message.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          {message.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      {/* Profile & Local AI Preferences */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col gap-5"
      >
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <User className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">Profile & Study Preferences</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              type="text"
              disabled
              value={profile?.email || ""}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-500 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Daily Review Goal (cards)
            </label>
            <input
              type="number"
              min={1}
              max={500}
              value={dailyStudyGoal}
              onChange={(e) => setDailyStudyGoal(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Timezone</label>
            <input
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="America/Los_Angeles"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 border-b border-slate-100 pb-3 pt-2">
          <Cpu className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Local-Only AI Engine Preferences (Cloud AI Disabled)
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Preferred Local Engine
            </label>
            <select
              value={preferredEngine}
              onChange={(e) => setPreferredEngine(e.target.value as LocalEnginePreference)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm"
            >
              <option value="local-qwen">Python Qwen 2.5 3B (api_server.py)</option>
              <option value="ollama">Local Ollama Daemon</option>
              <option value="heuristic">Non-AI Heuristic Parser</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Preferred Ollama Model
            </label>
            <input
              type="text"
              value={preferredOllamaModel}
              onChange={(e) => setPreferredOllamaModel(e.target.value)}
              placeholder="qwen2.5:3b"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Qwen LoRA Adapter
            </label>
            <input
              type="text"
              value={preferredLoraAdapter}
              onChange={(e) => setPreferredLoraAdapter(e.target.value)}
              placeholder="base"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || Boolean(session?.user?.isDemo)}
            className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {session?.user?.isDemo ? "Demo Profile Read-Only" : "Save Preferences"}
          </button>
        </div>
      </form>

      {/* Password Security */}
      {profile?.role !== "demo" && !session?.user?.isDemo && (
        <form
          onSubmit={handleChangePassword}
          className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col gap-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <KeyRound className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">Password & Sign-In Methods</h2>
          </div>

          <p className="text-xs text-slate-500">
            Active providers: {profile?.providers.join(", ") || "credentials"}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {profile?.hasPassword && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 chars, letters + numbers"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl text-xs font-medium border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Update Password
            </button>
          </div>
        </form>
      )}

      {/* Local IndexedDB Storage Boundary */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col gap-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <HardDrive className="w-4 h-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Local Browser Storage Ownership & Quota
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-slate-500 block">Storage Namespace</span>
            <strong className="text-slate-900 font-mono break-all">
              {session?.user?.id
                ? resolveStorageNamespace({
                    id: session.user.id,
                    role: session.user.role,
                    isDemo: session.user.isDemo,
                  })
                : "unauthenticated"}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-slate-500 block">Origin Usage / Quota</span>
            <strong className="text-slate-900">
              {formatBytes(storageInfo?.usageBytes ?? null)} /{" "}
              {formatBytes(storageInfo?.quotaBytes ?? null)}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-slate-500 block">Cross-Device Sync</span>
            <strong className="text-slate-900">Local-Only (Use ZIP Backup)</strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <p className="text-xs text-slate-500 max-w-xl">
            All personal folders, notes, flashcards, and FSRS review history are isolated to this
            account&apos;s IndexedDB database on this browser.
          </p>
          <div className="flex items-center gap-2">
            {session?.user?.isDemo && (
              <button
                type="button"
                onClick={handleResetDemo}
                className="px-3 py-2 rounded-xl text-xs font-medium text-amber-800 border border-amber-300 bg-amber-50 hover:bg-amber-100 flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Demo Data
              </button>
            )}
            <button
              type="button"
              onClick={handleClearLocalData}
              className="px-3 py-2 rounded-xl text-xs font-medium text-red-600 border border-red-200 hover:bg-red-50 flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Erase Local Store
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
