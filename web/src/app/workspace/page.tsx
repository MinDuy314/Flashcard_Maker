import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { WorkspaceDashboard } from "@/components/workspace/WorkspaceDashboard";

export default async function WorkspacePage() {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login?callbackUrl=/workspace");
  }

  return <WorkspaceDashboard user={user} />;
}
