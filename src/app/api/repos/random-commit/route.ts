import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { runRepoUpdate, syncAllGithubReposToState } from "@/lib/github-engine";
import { loadState, pickRandomEligibleRepos } from "@/lib/store";
import type { CommitRunResult } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const randomSchema = z.object({
  count: z.number().int().min(1).max(3).default(1),
  dryRun: z.boolean().default(false),
  preferredModelId: z.string().trim().max(120).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as unknown;
  const parsed = randomSchema.safeParse(body);
  const count = parsed.success ? parsed.data.count : 1;
  const dryRun = parsed.success ? parsed.data.dryRun : false;
  const preferredModelId =
    parsed.success && parsed.data.preferredModelId && parsed.data.preferredModelId !== "auto"
      ? parsed.data.preferredModelId
      : undefined;

  let state = await loadState();
  if (state.repos.filter((r) => r.enabled && !r.isFork).length === 0) {
    const synced = await syncAllGithubReposToState();
    if (!synced.ok || synced.repos.length === 0) {
      return NextResponse.json(
        { ok: false, error: synced.error ?? "No enabled standalone repositories found." },
        { status: 400 },
      );
    }
    state = await loadState();
  }

  const targets = pickRandomEligibleRepos(state, count);
  if (targets.length === 0) {
    return NextResponse.json(
      { ok: false, error: "No enabled standalone repositories available." },
      { status: 400 },
    );
  }

  const results: CommitRunResult[] = [];
  for (const repo of targets) {
    const res = await runRepoUpdate(repo.id, {
      dryRun,
      triggerSource: "manual",
      preferredModelId,
      repoSnapshot: repo,
    });
    results.push(res);
  }

  const anyOk = results.some((r) => r.ok);
  return NextResponse.json(
    { ok: anyOk, results, count: results.length },
    { status: anyOk ? 200 : 400 },
  );
}
