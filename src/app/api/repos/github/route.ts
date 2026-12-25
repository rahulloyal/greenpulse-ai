import { NextResponse } from "next/server";
import { requireDashboardSession } from "@/lib/auth-guard";
import { listUserGithubRepos } from "@/lib/github-engine";
import { loadState, resolveGithubToken } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const state = await loadState();
  const token = resolveGithubToken(state);
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "Connect a GitHub token in Settings first." },
      { status: 400 },
    );
  }
  const result = await listUserGithubRepos(token);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 502 });
  }
  return NextResponse.json({ ok: true, repos: result.repos });
}
