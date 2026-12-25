import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { syncAllGithubReposToState, verifyGithubToken } from "@/lib/github-engine";
import { encryptSecret, maskSecret } from "@/lib/security";
import { appendActivity, updateState } from "@/lib/store";

export const dynamic = "force-dynamic";

const settingsSchema = z.object({
  automationEnabled: z.boolean().optional(),
  rotationStrategy: z.enum(["round-robin-least-recent", "priority-first"]).optional(),
  minCommitsPerDay: z.number().int().min(1).max(10).optional(),
  maxCommitsPerDay: z.number().int().min(1).max(10).optional(),
  skipCi: z.boolean().optional(),
  authorName: z.string().max(120).optional(),
  authorEmail: z.string().max(200).optional(),
  timezone: z.string().max(64).optional(),
  workingHourStart: z.number().int().min(0).max(23).optional(),
  workingHourEnd: z.number().int().min(0).max(23).optional(),
  maxRouterAttempts: z.number().int().min(1).max(30).optional(),
  routerTimeBudgetMs: z.number().int().min(5000).max(55000).optional(),
  enableTemplateFallback: z.boolean().optional(),
  githubToken: z.string().trim().max(300).optional(),
  disconnectGithub: z.boolean().optional(),
});

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid settings payload" },
      { status: 400 },
    );
  }
  const d = parsed.data;

  let verifiedGithub: Awaited<ReturnType<typeof verifyGithubToken>> | null = null;
  if (d.githubToken && d.githubToken.length > 0) {
    verifiedGithub = await verifyGithubToken(d.githubToken);
    if (!verifiedGithub.ok) {
      return NextResponse.json(
        { ok: false, error: verifiedGithub.error ?? "GitHub token verification failed." },
        { status: 400 },
      );
    }
  }

  const publicSettings = await updateState((state) => {
    if (d.automationEnabled !== undefined) state.settings.automationEnabled = d.automationEnabled;
    if (d.rotationStrategy !== undefined) state.settings.rotationStrategy = d.rotationStrategy;
    if (d.minCommitsPerDay !== undefined) {
      state.settings.minCommitsPerDay = d.minCommitsPerDay;
      state.settings.dailyPlan = null; // regenerate natural daily plan
    }
    if (d.maxCommitsPerDay !== undefined) {
      state.settings.maxCommitsPerDay = Math.max(
        state.settings.minCommitsPerDay,
        d.maxCommitsPerDay,
      );
      state.settings.dailyPlan = null;
    }
    if (d.skipCi !== undefined) state.settings.skipCi = d.skipCi;
    if (d.authorName !== undefined) state.settings.authorName = d.authorName.trim();
    if (d.authorEmail !== undefined) state.settings.authorEmail = d.authorEmail.trim();
    if (d.timezone !== undefined) state.settings.timezone = d.timezone.trim() || "UTC";
    if (d.workingHourStart !== undefined) state.settings.workingHourStart = d.workingHourStart;
    if (d.workingHourEnd !== undefined) state.settings.workingHourEnd = d.workingHourEnd;
    if (d.maxRouterAttempts !== undefined) state.settings.maxRouterAttempts = d.maxRouterAttempts;
    if (d.routerTimeBudgetMs !== undefined) state.settings.routerTimeBudgetMs = d.routerTimeBudgetMs;
    if (d.enableTemplateFallback !== undefined) {
      state.settings.enableTemplateFallback = d.enableTemplateFallback;
    }

    if (d.disconnectGithub) {
      state.settings.encryptedGithubToken = null;
      state.settings.githubTokenMasked = null;
      state.settings.githubUsername = null;
      state.settings.githubEmailOptions = [];
    } else if (d.githubToken && verifiedGithub?.ok) {
      state.settings.encryptedGithubToken = encryptSecret(d.githubToken);
      state.settings.githubTokenMasked = maskSecret(d.githubToken);
      state.settings.githubUsername = verifiedGithub.login ?? null;
      state.settings.githubEmailOptions = verifiedGithub.emails ?? [];
      if (!state.settings.authorName && verifiedGithub.name) {
        state.settings.authorName = verifiedGithub.name;
      }
      if (!state.settings.authorEmail && verifiedGithub.emails && verifiedGithub.emails.length > 0) {
        const primary = verifiedGithub.emails.find((e) => e.primary) ?? verifiedGithub.emails[0];
        if (primary) state.settings.authorEmail = primary.email;
      }
      appendActivity(state, {
        type: "settings",
        status: "success",
        repoFullName: null,
        mode: null,
        summary: `Connected GitHub account @${verifiedGithub.login} with ${verifiedGithub.emails?.length ?? 0} verified email option(s).`,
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
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { encryptedGithubToken: _omit, ...rest } = state.settings;
    return rest;
  });

  // Automatically import ALL standalone GitHub repos right after connecting a token!
  let syncedRepos = null;
  if (d.githubToken && verifiedGithub?.ok) {
    syncedRepos = await syncAllGithubReposToState(d.githubToken);
  }

  return NextResponse.json({
    ok: true,
    settings: publicSettings,
    github: verifiedGithub,
    syncedRepos,
  });
}
