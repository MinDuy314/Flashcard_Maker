import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { AnalyticsDashboard } from "@/components/analytics/AnalyticsDashboard";

export default async function AnalyticsPage() {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login?callbackUrl=/analytics");
  }

  return <AnalyticsDashboard user={user} />;
}
