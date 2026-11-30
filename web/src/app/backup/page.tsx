import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { BackupAndRetentionWorkbench } from "@/components/backup/BackupAndRetentionWorkbench";

export default async function BackupPage() {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login?callbackUrl=/backup");
  }

  return <BackupAndRetentionWorkbench user={user} />;
}
