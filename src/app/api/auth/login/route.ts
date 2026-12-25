import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createSessionToken,
  getSessionCookieName,
  isDashboardAuthRequired,
  safeCompare,
} from "@/lib/security";

const loginSchema = z.object({
  password: z.string().min(1),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isDashboardAuthRequired()) {
    return NextResponse.json({ ok: true, authRequired: false });
  }
  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Password is required" }, { status: 400 });
  }
  const expected = process.env.DASHBOARD_PASSWORD?.trim() ?? "";
  if (!safeCompare(parsed.data.password, expected)) {
    return NextResponse.json({ ok: false, error: "Invalid password" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set({
    name: getSessionCookieName(),
    value: createSessionToken(),
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}

export async function DELETE(): Promise<NextResponse> {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(getSessionCookieName());
  return res;
}
