import { NextResponse } from "next/server";
import { requireDashboardSession } from "@/lib/auth-guard";
import { syncAllGithubReposToState } from "@/lib/github-engine";
import { appendActivity, updateState } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const result = await syncAllGithubReposToState();
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  }

  await updateState((s) => {
    appendActivity(s, {
      type: "settings",
      status: "info",
      repoFullName: null,
      mode: null,
      summary: `Auto-synced ${result.total} standalone GitHub repo(s) (${result.added} new).`,
      commitSha: null,
      commitUrl: null,
      commitMessage: null,
      modelUsed: null,
      keyMasked: null,
      tokensTotal: 0,
      latencyMs: 0,
      fallbackUsed: false,
      beforeSnippet: null,
      afterSnippet: null,
      attempts: [],
    });
  });

  return NextResponse.json(result);
}
