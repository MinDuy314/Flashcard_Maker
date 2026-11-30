import { getCurrentSessionUser } from "@/lib/auth/session";
import { redirect } from "next/navigation";

export default async function IngestShellPage() {
  const user = await getCurrentSessionUser();
  if (!user) redirect("/login?callbackUrl=/ingest");
  return (
    <div className="max-w-5xl mx-auto px-4 py-10">
      <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">Knowledge Ingestion</h1>
        <p className="text-sm text-slate-500 mt-2">
          Document upload (MarkItDown + PyMuPDF) and YouTube transcript ingestion will be enabled in
          Phase 3 (<code>feature/knowledge-ingestion</code>).
        </p>
      </div>
    </div>
  );
}
