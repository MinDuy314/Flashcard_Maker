import Link from "next/link";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { redirect } from "next/navigation";

export default async function WorkspaceShellPage() {
  const user = await getCurrentSessionUser();
  if (!user) redirect("/login?callbackUrl=/workspace");

  return (
    <div className="max-w-5xl mx-auto px-4 py-10">
      <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">Personal Workspace</h1>
        <p className="text-sm text-slate-600 mt-2">
          Signed in as <strong>{user.name}</strong> ({user.email}).
        </p>
        <p className="text-xs text-slate-500 mt-2">
          Workspace folders, notes, tags, favorites, and search will be wired in Phase 2 (
          <code>feature/workspace</code>). Meanwhile you can manage your account in{" "}
          <Link href="/settings" className="text-indigo-600 underline">
            Settings
          </Link>{" "}
          or use{" "}
          <Link href="/" className="text-indigo-600 underline">
            Quick Studio
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
