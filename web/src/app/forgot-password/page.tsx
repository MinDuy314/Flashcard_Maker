"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { AlertCircle, CheckCircle2, Mail } from "lucide-react";

export default function ForgotPasswordPage() {
  const { data: session } = useSession();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setStatus(null);

    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (res.ok && data.delivered) {
        setStatus({ type: "success", message: data.message });
      } else {
        setStatus({
          type: "error",
          message:
            data.message ||
            data.error ||
            "Password reset email delivery could not be confirmed.",
        });
      }
    } catch {
      setStatus({
        type: "error",
        message: "Failed to contact password recovery service.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8 flex flex-col gap-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Recover password</h1>
          <p className="text-xs text-slate-500 mt-1">
            Enter your account email. A reset link will be sent only if an email transport is
            configured.
          </p>
        </div>

        {session?.user?.isDemo ? (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
            Demo Sandbox accounts do not have passwords and cannot request password resets. Sign out
            first or create a personal account to use password recovery.
          </div>
        ) : (
          <>
            {status && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                  status.type === "success"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : "bg-amber-50 border-amber-200 text-amber-900"
                }`}
              >
                {status.type === "success" ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{status.message}</span>
              </div>
            )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-slate-700 mb-1">
              Email address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? "Sending..." : "Send Reset Link"}
          </button>
        </form>
          </>
        )}

        <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 flex justify-between">
          <Link href="/login" className="text-indigo-600 hover:text-indigo-800 font-medium">
            Back to Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
