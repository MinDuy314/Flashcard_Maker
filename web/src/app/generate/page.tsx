import React, { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { GenerationWorkbench } from "@/components/generate/GenerationWorkbench";

export default async function GeneratePage() {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login?callbackUrl=/generate");
  }

  return (
    <Suspense
      fallback={
        <div className="max-w-7xl mx-auto px-4 py-10 text-sm text-slate-500">
          Loading generation studio...
        </div>
      }
    >
      <GenerationWorkbench user={user} />
    </Suspense>
  );
}
