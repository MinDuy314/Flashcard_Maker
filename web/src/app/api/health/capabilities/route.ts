import { NextResponse } from "next/server";
import {
  isDemoModeEnabled,
  isGoogleOAuthConfigured,
} from "@/lib/auth/auth.config";
import { getEmailTransportStatus } from "@/lib/email/transport";

export const dynamic = "force-dynamic";

export async function GET() {
  const email = getEmailTransportStatus();
  return NextResponse.json({
    googleOAuthEnabled: isGoogleOAuthConfigured(),
    demoEnabled: isDemoModeEnabled(),
    emailConfigured: email.configured,
    emailProvider: email.provider,
    localFirstAI: true,
    cloudAiEnabled: false,
  });
}
