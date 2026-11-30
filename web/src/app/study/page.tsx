import React, { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { StudyPlayer } from "@/components/study/StudyPlayer";

export default async function StudyPage() {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login?callbackUrl=/study");
  }

  return (
    <Suspense
      fallback={
        <div className="max-w-4xl mx-auto px-4 py-12 text-sm text-slate-500">
          Loading study player...
        </div>
      }
    >
      <StudyPlayer user={user} />
    </Suspense>
  );
}
