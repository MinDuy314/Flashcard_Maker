import { getCurrentSessionUser } from "@/lib/auth/session";
import { redirect } from "next/navigation";

export default async function BackupShellPage() {
  const user = await getCurrentSessionUser();
  if (!user) redirect("/login?callbackUrl=/backup");
  return (
    <div className="max-w-5xl mx-auto px-4 py-10">
      <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">Storage Retention & ZIP Backup</h1>
        <p className="text-sm text-slate-500 mt-2">
          24h extraction retention, 30-day protected reconfirmation, and verified ZIP backup/restore
          will be enabled in Phase 6 (<code>feature/storage-retention-backup</code>).
        </p>
      </div>
    </div>
  );
}
