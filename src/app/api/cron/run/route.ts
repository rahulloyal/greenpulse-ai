import { NextRequest, NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/security";
import { appendActivity, loadState, selectNextRepo, updateState } from "@/lib/store";
import { runRepoUpdate } from "@/lib/github-engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleCron(req: NextRequest): Promise<NextResponse> {
  if (!verifyCronRequest(req.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, error: "Unauthorized cron request" }, { status: 401 });
  }

  const state = await loadState();
  if (!state.settings.automationEnabled) {
    return NextResponse.json({ ok: true, skipped: true, reason: "Automation is paused." });
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const commitsToday = state.activities.filter(
    (a) => a.type === "commit" && a.status === "success" && a.timestamp.slice(0, 10) === todayIso,
  ).length;
  if (commitsToday >= state.settings.maxCommitsPerDay) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: `Daily commit cap reached (${commitsToday}/${state.settings.maxCommitsPerDay}).`,
    });
  }

  const target = selectNextRepo(state);
  if (!target) {
    await updateState((s) => {
      s.settings.lastCronRunAt = new Date().toISOString();
      appendActivity(s, {
        type: "rotation",
        status: "warning",
        repoFullName: null,
        mode: null,
        summary: "Cron fired but no enabled standalone repositories are configured.",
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
    return NextResponse.json({ ok: true, skipped: true, reason: "No enabled repositories configured." });
  }

  const result = await runRepoUpdate(target.id, { dryRun: false, triggerSource: "cron" });
  return NextResponse.json({ ok: result.ok, result }, { status: result.ok ? 200 : 500 });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleCron(req);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleCron(req);
}
