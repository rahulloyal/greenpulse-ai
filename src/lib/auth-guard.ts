import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSessionCookieName, isDashboardAuthRequired, verifySessionToken } from "./security";

export async function requireDashboardSession(): Promise<NextResponse | null> {
  if (!isDashboardAuthRequired()) return null;
  const cookieStore = await cookies();
  const token = cookieStore.get(getSessionCookieName())?.value;
  if (!verifySessionToken(token)) {
    return NextResponse.json({ ok: false, error: "Authentication required" }, { status: 401 });
  }
  return null;
}
