import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { runRepoUpdate } from "@/lib/github-engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const modeEnum = z.enum([
  "health-digest",
  "til-insight",
  "changelog-brief",
  "roadmap-note",
  "profile-sync",
]);

const runSchema = z.object({
  dryRun: z.boolean().default(true),
  customNote: z.string().trim().max(300).optional(),
  preferredModelId: z.string().trim().max(120).optional(),
  repoSnapshot: z
    .object({
      owner: z.string().min(1).max(100),
      repo: z.string().min(1).max(100),
      fullName: z.string().min(1).max(205).optional(),
      defaultBranch: z.string().min(1).max(100).optional(),
      readmePath: z.string().min(1).max(200).optional(),
      mode: modeEnum.optional(),
      enabled: z.boolean().optional(),
      isPrivate: z.boolean().optional(),
      isFork: z.boolean().optional(),
      demoUrl: z.string().max(400).optional(),
      customFocus: z.string().max(300).optional(),
      description: z.string().max(400).optional(),
      language: z.string().max(60).optional(),
    })
    .optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing repository ID" }, { status: 400 });
  }
  const body = (await req.json().catch(() => ({}))) as unknown;
  const parsed = runSchema.safeParse(body);
  const dryRun = parsed.success ? parsed.data.dryRun : true;
  const customNote = parsed.success ? parsed.data.customNote : undefined;
  const repoSnapshot = parsed.success ? parsed.data.repoSnapshot : undefined;
  const preferredModelId =
    parsed.success && parsed.data.preferredModelId && parsed.data.preferredModelId !== "auto"
      ? parsed.data.preferredModelId
      : undefined;

  try {
    const result = await runRepoUpdate(id, {
      dryRun,
      triggerSource: "manual",
      customNote,
      preferredModelId,
      repoSnapshot,
    });
    return NextResponse.json({ ok: result.ok, result }, { status: result.ok ? 200 : 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to run repository update";
    return NextResponse.json({ ok: false, error: msg }, { status: 404 });
  }
}
