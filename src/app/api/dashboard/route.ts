import { NextResponse } from "next/server";
import { getPublicDashboardSnapshot } from "@/lib/store";
import { requireDashboardSession } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;
  const snapshot = await getPublicDashboardSnapshot();
  return NextResponse.json({ ok: true, data: snapshot });
}
