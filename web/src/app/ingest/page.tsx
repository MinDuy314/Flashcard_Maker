import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { IngestWorkbench } from "@/components/ingest/IngestWorkbench";

export default async function IngestPage() {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login?callbackUrl=/ingest");
  }

  return <IngestWorkbench user={user} />;
}
