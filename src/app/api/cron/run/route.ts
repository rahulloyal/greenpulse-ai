import { NextRequest, NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/security";
import {
  appendActivity,
  ensureDailyCommitPlan,
  loadState,
  pickRandomEligibleRepos,
  updateState,
} from "@/lib/store";
import { runRepoUpdate, syncAllGithubReposToState } from "@/lib/github-engine";
import type { CommitRunResult } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleCron(req: NextRequest): Promise<NextResponse> {
  if (!verifyCronRequest(req.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, error: "Unauthorized cron request" }, { status: 401 });
  }

  let state = await loadState();
  if (!state.settings.automationEnabled) {
    return NextResponse.json({ ok: true, skipped: true, reason: "Automation is paused." });
  }

  // On cold serverless starts without Redis, auto-discover repos from GITHUB_TOKEN
  if (state.repos.filter((r) => r.enabled && !r.isFork).length === 0) {
    await syncAllGithubReposToState();
    state = await loadState();
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const plan = await updateState((s) => ensureDailyCommitPlan(s, todayIso));

  const commitsToday = state.activities.filter(
    (a) => a.type === "commit" && a.status === "success" && a.timestamp.slice(0, 10) === todayIso,
  ).length;

  const remaining = plan.targetCommits - commitsToday;
  if (remaining <= 0) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: `Today's natural target reached (${commitsToday}/${plan.targetCommits}).`,
      plan,
    });
  }

  // mode=hourly (e.g. free cron-job.org): commit 1 only if current local hour >= next planned hour
  // mode=daily (default Vercel Hobby cron): execute today's randomized batch (1..max remaining) across distinct repos
  const isHourly = req.nextUrl.searchParams.get("mode") === "hourly";
  let commitsToRun = remaining;

  if (isHourly) {
    const nowHour = Number(
      new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        hour12: false,
        timeZone: state.settings.timezone || "Asia/Kolkata",
      }).format(new Date()),
    );
    const dueHour = plan.plannedHours.find(
      (h) => h <= nowHour && !plan.completedHours.includes(h),
    );
    if (dueHour === undefined) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: `Waiting for next random slot (current hour ${nowHour}:00, planned: ${plan.plannedHours.join(", ")}).`,
        plan,
      });
    }
    commitsToRun = 1;
    await updateState((s) => {
      if (s.settings.dailyPlan && !s.settings.dailyPlan.completedHours.includes(dueHour)) {
        s.settings.dailyPlan.completedHours.push(dueHour);
      }
    });
  } else {
    // Keep daily Vercel Hobby cron well inside serverless time budget (max 3 commits per run)
    commitsToRun = Math.min(remaining, 3);
  }

  const targets = pickRandomEligibleRepos(state, commitsToRun);
  if (targets.length === 0) {
    await updateState((s) => {
      s.settings.lastCronRunAt = new Date().toISOString();
      appendActivity(s, {
        type: "rotation",
        status: "warning",
        repoFullName: null,
        mode: null,
        summary: "Cron fired but no enabled standalone repositories were found.",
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

  const results: CommitRunResult[] = [];
  for (const target of targets) {
    const res = await runRepoUpdate(target.id, {
      dryRun: false,
      triggerSource: "cron",
      repoSnapshot: target,
    });
    results.push(res);
  }

  await updateState((s) => {
    s.settings.lastCronRunAt = new Date().toISOString();
    if (s.settings.dailyPlan && s.settings.dailyPlan.date === todayIso) {
      s.settings.dailyPlan.commitsDone += results.filter((r) => r.committed).length;
    }
  });

  const anyOk = results.some((r) => r.ok);
  return NextResponse.json(
    { ok: anyOk, plannedToday: plan.targetCommits, executed: results.length, results },
    { status: anyOk ? 200 : 500 },
  );
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleCron(req);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleCron(req);
}
