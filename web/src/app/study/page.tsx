import { getCurrentSessionUser } from "@/lib/auth/session";
import { redirect } from "next/navigation";

export default async function StudyShellPage() {
  const user = await getCurrentSessionUser();
  if (!user) redirect("/login?callbackUrl=/study");
  return (
    <div className="max-w-5xl mx-auto px-4 py-10">
      <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">Adaptive Study Engine</h1>
        <p className="text-sm text-slate-500 mt-2">
          Continuous study mode with FSRS spaced repetition and local AI typed-answer evaluation
          will be enabled in Phase 5 (<code>feature/adaptive-study</code>).
        </p>
      </div>
    </div>
  );
}
