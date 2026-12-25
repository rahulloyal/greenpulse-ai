import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { sanitizeFilePath, sanitizeRepoSegment, validateExternalHttpUrl } from "@/lib/security";
import { loadState, updateState } from "@/lib/store";

export const dynamic = "force-dynamic";

const modeEnum = z.enum([
  "health-digest",
  "til-insight",
  "changelog-brief",
  "roadmap-note",
  "profile-sync",
]);

const addRepoSchema = z.object({
  owner: z.string().min(1).max(100),
  repo: z.string().min(1).max(100),
  defaultBranch: z.string().min(1).max(100).default("main"),
  readmePath: z.string().min(1).max(200).default("README.md"),
  mode: modeEnum.default("health-digest"),
  enabled: z.boolean().default(true),
  isPrivate: z.boolean().default(false),
  isFork: z.boolean().default(false),
  demoUrl: z.string().max(400).default(""),
  customFocus: z.string().max(300).default(""),
  description: z.string().max(400).default(""),
  language: z.string().max(60).default("General"),
});

const patchRepoSchema = z.object({
  id: z.string().min(1),
  defaultBranch: z.string().min(1).max(100).optional(),
  readmePath: z.string().min(1).max(200).optional(),
  mode: modeEnum.optional(),
  enabled: z.boolean().optional(),
  demoUrl: z.string().max(400).optional(),
  customFocus: z.string().max(300).optional(),
  description: z.string().max(400).optional(),
  language: z.string().max(60).optional(),
});

export async function GET(): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;
  const state = await loadState();
  return NextResponse.json({ ok: true, repos: state.repos });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = addRepoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid repository payload" },
      { status: 400 },
    );
  }
  const d = parsed.data;
  if (!sanitizeRepoSegment(d.owner) || !sanitizeRepoSegment(d.repo) || !sanitizeFilePath(d.readmePath)) {
    return NextResponse.json(
      { ok: false, error: "Owner, repo name, or README path contains invalid characters." },
      { status: 400 },
    );
  }
  if (d.demoUrl.trim()) {
    const check = validateExternalHttpUrl(d.demoUrl);
    if (!check.ok) {
      return NextResponse.json({ ok: false, error: check.error }, { status: 400 });
    }
  }

  const fullName = `${d.owner}/${d.repo}`;
  const created = await updateState((state) => {
    const existing = state.repos.find((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
    if (existing) {
      return { duplicate: true as const, repo: existing };
    }
    const repo = {
      id: crypto.randomUUID(),
      owner: d.owner,
      repo: d.repo,
      fullName,
      defaultBranch: d.defaultBranch,
      readmePath: d.readmePath,
      mode: d.mode,
      enabled: d.isFork ? false : d.enabled,
      isPrivate: d.isPrivate,
      isFork: d.isFork,
      demoUrl: d.demoUrl.trim(),
      customFocus: d.customFocus.trim(),
      description: d.description.trim(),
      language: d.language.trim() || "General",
      lastUpdatedAt: null,
      lastCommitSha: null,
      lastCommitUrl: null,
      lastDemoStatus: null,
      lastDemoLatencyMs: null,
      totalCommits: 0,
    };
    state.repos.unshift(repo);
    return { duplicate: false as const, repo };
  });

  if (created.duplicate) {
    return NextResponse.json({ ok: false, error: "Repository is already in your workspace." }, { status: 409 });
  }
  return NextResponse.json({ ok: true, repo: created.repo }, { status: 201 });
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = patchRepoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid update payload" }, { status: 400 });
  }
  const d = parsed.data;
  if (d.readmePath && !sanitizeFilePath(d.readmePath)) {
    return NextResponse.json({ ok: false, error: "Invalid README path" }, { status: 400 });
  }
  if (d.demoUrl && d.demoUrl.trim()) {
    const check = validateExternalHttpUrl(d.demoUrl);
    if (!check.ok) {
      return NextResponse.json({ ok: false, error: check.error }, { status: 400 });
    }
  }

  const updated = await updateState((state) => {
    const target = state.repos.find((r) => r.id === d.id);
    if (!target) return null;
    if (d.defaultBranch !== undefined) target.defaultBranch = d.defaultBranch;
    if (d.readmePath !== undefined) target.readmePath = d.readmePath;
    if (d.mode !== undefined) target.mode = d.mode;
    if (d.enabled !== undefined) target.enabled = target.isFork ? false : d.enabled;
    if (d.demoUrl !== undefined) target.demoUrl = d.demoUrl.trim();
    if (d.customFocus !== undefined) target.customFocus = d.customFocus.trim();
    if (d.description !== undefined) target.description = d.description.trim();
    if (d.language !== undefined) target.language = d.language.trim() || "General";
    return target;
  });

  if (!updated) {
    return NextResponse.json({ ok: false, error: "Repository not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, repo: updated });
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing repo id" }, { status: 400 });
  }
  const removed = await updateState((state) => {
    const idx = state.repos.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    state.repos.splice(idx, 1);
    return true;
  });
  if (!removed) {
    return NextResponse.json({ ok: false, error: "Repository not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
