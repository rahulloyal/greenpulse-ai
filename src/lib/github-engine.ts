import {
  CommitRunResult,
  DryRunResult,
  ManagedRepo,
  UpdateMode,
} from "./types";
import {
  sanitizeFilePath,
  sanitizeRepoSegment,
  validateExternalHttpUrl,
} from "./security";
import { appendActivity, resolveGithubToken, updateState, loadState } from "./store";
import { runGroqWithFailover } from "./groq-router";

const GITHUB_API_BASE = "https://api.github.com";
export const MARKER_START = "<!-- GREENPULSE:START -->";
export const MARKER_END = "<!-- GREENPULSE:END -->";

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "GreenPulse-AI-Studio/1.0",
  };
}

export interface GithubVerifyResult {
  ok: boolean;
  login?: string;
  name?: string;
  avatarUrl?: string;
  emails?: Array<{ email: string; primary: boolean; verified: boolean }>;
  error?: string;
}

export async function verifyGithubToken(token: string): Promise<GithubVerifyResult> {
  try {
    const userRes = await fetch(`${GITHUB_API_BASE}/user`, {
      headers: githubHeaders(token),
      cache: "no-store",
    });
    if (!userRes.ok) {
      return { ok: false, error: `GitHub auth failed with HTTP ${userRes.status}` };
    }
    const user = (await userRes.json()) as {
      id: number;
      login: string;
      name?: string | null;
      email?: string | null;
      avatar_url?: string;
    };

    const emails: Array<{ email: string; primary: boolean; verified: boolean }> = [];
    const noreply = `${user.id}+${user.login}@users.noreply.github.com`;

    try {
      const emailRes = await fetch(`${GITHUB_API_BASE}/user/emails`, {
        headers: githubHeaders(token),
        cache: "no-store",
      });
      if (emailRes.ok) {
        const list = (await emailRes.json()) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>;
        for (const item of list) {
          if (item.verified) {
            emails.push({ email: item.email, primary: item.primary, verified: item.verified });
          }
        }
      }
    } catch {
      // Fine-grained PATs may not have email scope; fall back to noreply email
    }

    if (user.email && !emails.some((e) => e.email === user.email)) {
      emails.push({ email: user.email, primary: true, verified: true });
    }
    if (!emails.some((e) => e.email === noreply)) {
      emails.push({ email: noreply, primary: emails.length === 0, verified: true });
    }

    return {
      ok: true,
      login: user.login,
      name: user.name ?? user.login,
      avatarUrl: user.avatar_url,
      emails,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error" };
  }
}

export interface GithubRepoSummary {
  owner: string;
  repo: string;
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
  isFork: boolean;
  description: string;
  language: string;
  homepage: string;
  stars: number;
  openIssues: number;
}

export async function listUserGithubRepos(token: string): Promise<{
  ok: boolean;
  repos: GithubRepoSummary[];
  error?: string;
}> {
  try {
    const res = await fetch(
      `${GITHUB_API_BASE}/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator`,
      { headers: githubHeaders(token), cache: "no-store" },
    );
    if (!res.ok) {
      return { ok: false, repos: [], error: `GitHub API returned HTTP ${res.status}` };
    }
    const items = (await res.json()) as Array<{
      name: string;
      full_name: string;
      owner: { login: string };
      default_branch: string;
      private: boolean;
      fork: boolean;
      description: string | null;
      language: string | null;
      homepage: string | null;
      stargazers_count: number;
      open_issues_count: number;
    }>;

    return {
      ok: true,
      repos: items.map((r) => ({
        owner: r.owner.login,
        repo: r.name,
        fullName: r.full_name,
        defaultBranch: r.default_branch,
        isPrivate: r.private,
        isFork: r.fork,
        description: r.description ?? "",
        language: r.language ?? "General",
        homepage: r.homepage ?? "",
        stars: r.stargazers_count,
        openIssues: r.open_issues_count,
      })),
    };
  } catch (err) {
    return { ok: false, repos: [], error: err instanceof Error ? err.message : "Network error" };
  }
}

export interface ReadmeFileState {
  exists: boolean;
  content: string;
  sha: string | null;
}

export async function fetchReadmeContent(
  token: string,
  owner: string,
  repo: string,
  readmePath: string,
  branch: string,
): Promise<ReadmeFileState> {
  if (!sanitizeRepoSegment(owner) || !sanitizeRepoSegment(repo) || !sanitizeFilePath(readmePath)) {
    throw new Error("Invalid repository owner, name, or README path.");
  }
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${readmePath.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers: githubHeaders(token), cache: "no-store" });
  if (res.status === 404) {
    return { exists: false, content: "", sha: null };
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch ${readmePath}: HTTP ${res.status}`);
  }
  const json = (await res.json()) as { content?: string; sha?: string; encoding?: string };
  const raw = json.encoding === "base64" && json.content ? Buffer.from(json.content, "base64").toString("utf8") : "";
  return { exists: true, content: raw, sha: json.sha ?? null };
}

export function extractMarkerBlock(readmeContent: string): string | null {
  const startIdx = readmeContent.indexOf(MARKER_START);
  const endIdx = readmeContent.indexOf(MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return null;
  }
  return readmeContent.slice(startIdx, endIdx + MARKER_END.length);
}

export function applyMarkerBlock(readmeContent: string, newInnerContent: string): {
  nextContent: string;
  beforeBlock: string | null;
  afterBlock: string;
  changed: boolean;
} {
  const trimmedInner = newInnerContent.trim();
  const afterBlock = `${MARKER_START}\n${trimmedInner}\n${MARKER_END}`;
  const startIdx = readmeContent.indexOf(MARKER_START);
  const endIdx = readmeContent.indexOf(MARKER_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const beforeBlock = readmeContent.slice(startIdx, endIdx + MARKER_END.length);
    const nextContent =
      readmeContent.slice(0, startIdx) + afterBlock + readmeContent.slice(endIdx + MARKER_END.length);
    return { nextContent, beforeBlock, afterBlock, changed: beforeBlock !== afterBlock };
  }

  const spacer = readmeContent.trim().length === 0 ? "" : readmeContent.endsWith("\n") ? "\n" : "\n\n";
  const nextContent = `${readmeContent}${spacer}${afterBlock}\n`;
  return { nextContent, beforeBlock: null, afterBlock, changed: true };
}

export async function pingDemoUrl(rawUrl: string): Promise<{
  url: string;
  ok: boolean;
  status: number | null;
  latencyMs: number | null;
  error?: string;
} | null> {
  if (!rawUrl.trim()) return null;
  const validated = validateExternalHttpUrl(rawUrl);
  if (!validated.ok) {
    return { url: rawUrl, ok: false, status: null, latencyMs: null, error: validated.error };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const start = Date.now();
  try {
    const res = await fetch(validated.url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      cache: "no-store",
    });
    return {
      url: validated.url,
      ok: res.ok,
      status: res.status,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      url: validated.url,
      ok: false,
      status: null,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : "Ping failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildCommitMessage(mode: UpdateMode, repoName: string, skipCi: boolean): string {
  const map: Record<UpdateMode, string> = {
    "health-digest": `docs(${repoName}): refresh project health status`,
    "til-insight": `docs(${repoName}): add concise engineering note`,
    "changelog-brief": `docs(${repoName}): update maintenance snapshot`,
    "roadmap-note": `docs(${repoName}): update improvement focus note`,
    "profile-sync": `docs(profile): refresh live focus digest`,
  };
  const base = map[mode] ?? `docs(${repoName}): update README summary`;
  return skipCi ? `${base} [skip ci]` : base;
}

function buildAiPrompts(
  repo: ManagedRepo,
  demoCheck: { url: string; ok: boolean; status: number | null; latencyMs: number | null } | null,
  dateLabel: string,
  customNote?: string,
): { systemPrompt: string; userPrompt: string; fallbackText: string } {
  const demoLine = demoCheck
    ? demoCheck.ok
      ? `Live Demo: ${demoCheck.url} (Online, HTTP ${demoCheck.status}, ${demoCheck.latencyMs}ms)`
      : `Live Demo: ${demoCheck.url} (Check failed${demoCheck.status ? `, HTTP ${demoCheck.status}` : ""})`
    : "Live Demo: Not configured";

  const modeInstructions: Record<UpdateMode, string> = {
    "health-digest":
      "Write a crisp 2-bullet Project Health Snapshot noting maintenance posture and one practical reliability tip relevant to its language/stack. Include the live demo line if provided.",
    "til-insight":
      "Write one concise 'Engineering Note' (2-3 sentences max) sharing a genuinely useful, non-generic tip relevant to the repository's tech stack or focus area.",
    "changelog-brief":
      "Write a compact 2-3 bullet Maintenance Digest summarizing focus areas worth reviewing next (docs, tests, dependencies, performance) without inventing fake commits.",
    "roadmap-note":
      "Write a compact 'Next Iteration Idea' section with 2 short actionable backlog ideas tailored to this repository's description and language.",
    "profile-sync":
      "Write a sleek 2-3 line GitHub Profile Focus Card highlighting clean craftsmanship, continuous learning, and the current focus date.",
  };

  const systemPrompt = [
    "You generate ultra-clean, concise Markdown blocks for GitHub README files.",
    "Rules:",
    "- Output ONLY the Markdown content (no outer code fences, no HTML marker comments, no preamble).",
    "- Keep it under 90 words so the diff stays small, tasteful, and genuinely helpful.",
    "- Never fabricate fake releases, fake commit counts, fake benchmarks, or fake URLs.",
    "- Use clean heading `### Project Pulse` (or `### Developer Focus` for profile-sync) and end with an italic timestamp line.",
  ].join("\n");

  const userPrompt = [
    `Repository: ${repo.fullName}`,
    `Language / Stack: ${repo.language || "General"}`,
    `Description: ${repo.description || "Software project"}`,
    `Focus hint: ${repo.customFocus || "Maintainability, clarity, and reliability"}`,
    ...(customNote ? [`Requested update note: ${customNote}`] : []),
    `Date: ${dateLabel}`,
    demoLine,
    `Mode: ${repo.mode}`,
    `Task: ${modeInstructions[repo.mode]}`,
  ].join("\n");

  const fallbackLines = [
    repo.mode === "profile-sync" ? "### Developer Focus" : "### Project Pulse",
    "",
    demoCheck
      ? `- **Live Check:** \`${demoCheck.ok ? "Online" : "Attention"}\` (${demoCheck.status ?? "n/a"}, ${demoCheck.latencyMs ?? 0}ms)`
      : `- **Stack:** ${repo.language || "General"} · **Mode:** \`${repo.mode}\``,
    `- **Maintenance Focus:** ${customNote || repo.customFocus || "Keep docs accurate, dependencies current, and checks green."}`,
    "",
    `_Last refreshed: ${dateLabel}_`,
  ];

  return { systemPrompt, userPrompt, fallbackText: fallbackLines.join("\n") };
}

export async function syncAllGithubReposToState(tokenOverride?: string): Promise<{
  ok: boolean;
  added: number;
  total: number;
  repos: ManagedRepo[];
  error?: string;
}> {
  const current = await loadState();
  const token = tokenOverride?.trim() || resolveGithubToken(current);
  if (!token) {
    return {
      ok: false,
      added: 0,
      total: current.repos.length,
      repos: current.repos,
      error: "Connect a GitHub token first.",
    };
  }
  const list = await listUserGithubRepos(token);
  if (!list.ok) {
    return {
      ok: false,
      added: 0,
      total: current.repos.length,
      repos: current.repos,
      error: list.error,
    };
  }

  return await updateState((state) => {
    let added = 0;
    for (const r of list.repos) {
      if (r.isFork) continue; // forks never count on contribution graph
      const existing = state.repos.find((m) => m.fullName.toLowerCase() === r.fullName.toLowerCase());
      if (existing) {
        existing.defaultBranch = r.defaultBranch;
        existing.isPrivate = r.isPrivate;
        if (!existing.description && r.description) existing.description = r.description;
        if ((!existing.language || existing.language === "General") && r.language) {
          existing.language = r.language;
        }
        if (!existing.demoUrl && r.homepage) existing.demoUrl = r.homepage;
        continue;
      }
      state.repos.push({
        id: `${r.owner.toLowerCase()}_${r.repo.toLowerCase()}`,
        owner: r.owner,
        repo: r.repo,
        fullName: r.fullName,
        defaultBranch: r.defaultBranch,
        readmePath: "README.md",
        mode: r.repo.toLowerCase() === r.owner.toLowerCase() ? "profile-sync" : "health-digest",
        enabled: true,
        isPrivate: r.isPrivate,
        isFork: false,
        demoUrl: r.homepage ?? "",
        customFocus: "",
        description: r.description ?? "",
        language: r.language ?? "General",
        lastUpdatedAt: null,
        lastCommitSha: null,
        lastCommitUrl: null,
        lastDemoStatus: null,
        lastDemoLatencyMs: null,
        totalCommits: 0,
      });
      added += 1;
    }
    return { ok: true, added, total: state.repos.length, repos: state.repos };
  });
}

export async function runRepoUpdate(
  repoId: string,
  options: {
    dryRun: boolean;
    triggerSource: "manual" | "cron";
    customNote?: string;
    preferredModelId?: string;
    repoSnapshot?: Partial<ManagedRepo>;
  },
): Promise<CommitRunResult> {
  const state = await loadState();
  let repo =
    state.repos.find((r) => r.id === repoId) ??
    state.repos.find(
      (r) =>
        options.repoSnapshot?.fullName &&
        r.fullName.toLowerCase() === options.repoSnapshot.fullName.toLowerCase(),
    );

  // Resilient serverless lookup: adopt non-secret repo descriptor when Lambda memory is cold
  if (!repo && options.repoSnapshot?.owner && options.repoSnapshot?.repo) {
    const snap = options.repoSnapshot;
    const adopted: ManagedRepo = {
      id: repoId,
      owner: snap.owner!,
      repo: snap.repo!,
      fullName: snap.fullName || `${snap.owner}/${snap.repo}`,
      defaultBranch: snap.defaultBranch || "main",
      readmePath: snap.readmePath || "README.md",
      mode: snap.mode || "health-digest",
      enabled: snap.enabled ?? true,
      isPrivate: snap.isPrivate ?? false,
      isFork: snap.isFork ?? false,
      demoUrl: snap.demoUrl || "",
      customFocus: snap.customFocus || "",
      description: snap.description || "",
      language: snap.language || "General",
      lastUpdatedAt: null,
      lastCommitSha: null,
      lastCommitUrl: null,
      lastDemoStatus: null,
      lastDemoLatencyMs: null,
      totalCommits: 0,
    };
    repo = await updateState((s) => {
      const existing = s.repos.find((r) => r.fullName.toLowerCase() === adopted.fullName.toLowerCase());
      if (existing) return existing;
      s.repos.push(adopted);
      return adopted;
    });
  }

  // Last-resort lookup via GitHub API if repoId looks like owner/repo or owner_repo
  if (!repo) {
    const tokenForLookup = resolveGithubToken(state);
    if (tokenForLookup) {
      const synced = await syncAllGithubReposToState(tokenForLookup);
      repo = synced.repos.find(
        (r) =>
          r.id === repoId ||
          r.fullName.toLowerCase() === repoId.toLowerCase() ||
          `${r.owner}_${r.repo}`.toLowerCase() === repoId.toLowerCase(),
      );
    }
  }

  if (!repo) {
    throw new Error(
      "Repository not found on this server instance. Click 'Sync All Repos' in Repos or connect Upstash Redis for permanent cloud state.",
    );
  }

  const resolvedRepoId = repo.id;

  const token = resolveGithubToken(state);
  const dateLabel = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: state.settings.timezone || "UTC",
  });

  const demoCheck = await pingDemoUrl(repo.demoUrl);
  const prompts = buildAiPrompts(repo, demoCheck, dateLabel, options.customNote);
  const routerResult = await runGroqWithFailover({
    systemPrompt: prompts.systemPrompt,
    userPrompt: prompts.userPrompt,
    fallbackText: prompts.fallbackText,
    preferredModelId: options.preferredModelId,
    maxTokens: 650,
    temperature: 0.7,
  });

  const commitMessage = buildCommitMessage(repo.mode, repo.repo, state.settings.skipCi);
  let currentReadme = "";
  let currentSha: string | null = null;
  let warning: string | undefined;

  if (token) {
    try {
      const fetched = await fetchReadmeContent(
        token,
        repo.owner,
        repo.repo,
        repo.readmePath,
        repo.defaultBranch,
      );
      currentReadme = fetched.content;
      currentSha = fetched.sha;
    } catch (err) {
      warning = err instanceof Error ? err.message : "Could not load existing README.";
      if (!options.dryRun) {
        await updateState((s) => {
          appendActivity(s, {
            type: "error",
            status: "error",
            repoFullName: repo.fullName,
            mode: repo.mode,
            summary: `Failed to fetch ${repo.readmePath}: ${warning}`,
            commitSha: null,
            commitUrl: null,
            commitMessage,
            modelUsed: routerResult.modelUsed || null,
            keyMasked: routerResult.keyMasked || null,
            tokensTotal: routerResult.tokensTotal,
            latencyMs: routerResult.latencyMs,
            fallbackUsed: routerResult.fallbackUsed,
            beforeSnippet: null,
            afterSnippet: null,
            attempts: routerResult.attempts,
          });
        });
        return {
          ok: false,
          committed: false,
          repoFullName: repo.fullName,
          branch: repo.defaultBranch,
          readmePath: repo.readmePath,
          mode: repo.mode,
          commitMessage,
          beforeBlock: null,
          afterBlock: "",
          changed: false,
          demoCheck,
          routerResult,
          commitSha: null,
          commitUrl: null,
          commitError: warning,
        };
      }
    }
  } else {
    warning = "GitHub token not connected yet — showing generated preview without loading live README.";
  }

  if (!routerResult.ok) {
    const errMsg = routerResult.error ?? "AI generation failed.";
    await updateState((s) => {
      appendActivity(s, {
        type: "error",
        status: "error",
        repoFullName: repo.fullName,
        mode: repo.mode,
        summary: `AI router failed for ${repo.fullName}: ${errMsg}`,
        commitSha: null,
        commitUrl: null,
        commitMessage,
        modelUsed: null,
        keyMasked: null,
        tokensTotal: 0,
        latencyMs: routerResult.latencyMs,
        fallbackUsed: false,
        beforeSnippet: null,
        afterSnippet: null,
        attempts: routerResult.attempts,
      });
    });
    return {
      ok: false,
      committed: false,
      repoFullName: repo.fullName,
      branch: repo.defaultBranch,
      readmePath: repo.readmePath,
      mode: repo.mode,
      commitMessage,
      beforeBlock: null,
      afterBlock: "",
      changed: false,
      demoCheck,
      routerResult,
      commitSha: null,
      commitUrl: null,
      commitError: errMsg,
      warning,
    };
  }

  const patched = applyMarkerBlock(currentReadme, routerResult.text);

  if (options.dryRun) {
    await updateState((s) => {
      const target = s.repos.find((r) => r.id === resolvedRepoId);
      if (target && demoCheck) {
        target.lastDemoStatus = demoCheck.status;
        target.lastDemoLatencyMs = demoCheck.latencyMs;
      }
      appendActivity(s, {
        type: "dry-run",
        status: routerResult.fallbackUsed ? "warning" : "info",
        repoFullName: repo.fullName,
        mode: repo.mode,
        summary: `Preview generated for ${repo.fullName} via ${routerResult.modelUsed}`,
        commitSha: null,
        commitUrl: null,
        commitMessage,
        modelUsed: routerResult.modelUsed,
        keyMasked: routerResult.keyMasked,
        tokensTotal: routerResult.tokensTotal,
        latencyMs: routerResult.latencyMs,
        fallbackUsed: routerResult.fallbackUsed,
        beforeSnippet: patched.beforeBlock,
        afterSnippet: patched.afterBlock,
        attempts: routerResult.attempts,
      });
    });
    const dry: DryRunResult = {
      ok: true,
      repoFullName: repo.fullName,
      branch: repo.defaultBranch,
      readmePath: repo.readmePath,
      mode: repo.mode,
      commitMessage,
      beforeBlock: patched.beforeBlock,
      afterBlock: patched.afterBlock,
      changed: patched.changed,
      demoCheck,
      routerResult,
      warning,
    };
    return { ...dry, committed: false, commitSha: null, commitUrl: null };
  }

  if (!token) {
    return {
      ok: false,
      committed: false,
      repoFullName: repo.fullName,
      branch: repo.defaultBranch,
      readmePath: repo.readmePath,
      mode: repo.mode,
      commitMessage,
      beforeBlock: patched.beforeBlock,
      afterBlock: patched.afterBlock,
      changed: patched.changed,
      demoCheck,
      routerResult,
      commitSha: null,
      commitUrl: null,
      commitError: "GitHub token is required to push commits. Configure it in Settings.",
    };
  }

  if (!patched.changed) {
    return {
      ok: true,
      committed: false,
      repoFullName: repo.fullName,
      branch: repo.defaultBranch,
      readmePath: repo.readmePath,
      mode: repo.mode,
      commitMessage,
      beforeBlock: patched.beforeBlock,
      afterBlock: patched.afterBlock,
      changed: false,
      demoCheck,
      routerResult,
      commitSha: null,
      commitUrl: null,
      warning: "Generated block matched the existing README block; skipped duplicate commit.",
    };
  }

  const authorEmail = state.settings.authorEmail.trim();
  const authorName = state.settings.authorName.trim() || state.settings.githubUsername || repo.owner;

  const payload: {
    message: string;
    content: string;
    branch: string;
    sha?: string;
    author?: { name: string; email: string };
    committer?: { name: string; email: string };
  } = {
    message: commitMessage,
    content: Buffer.from(patched.nextContent, "utf8").toString("base64"),
    branch: repo.defaultBranch,
  };
  if (currentSha) payload.sha = currentSha;
  if (authorEmail) {
    payload.author = { name: authorName, email: authorEmail };
    payload.committer = { name: authorName, email: authorEmail };
  }

  const putUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/contents/${repo.readmePath.split("/").map(encodeURIComponent).join("/")}`;
  const putRes = await fetch(putUrl, {
    method: "PUT",
    headers: {
      ...githubHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!putRes.ok) {
    const errText = await putRes.text();
    const errMsg = `GitHub commit failed (HTTP ${putRes.status}): ${errText.slice(0, 180)}`;
    await updateState((s) => {
      appendActivity(s, {
        type: "error",
        status: "error",
        repoFullName: repo.fullName,
        mode: repo.mode,
        summary: errMsg,
        commitSha: null,
        commitUrl: null,
        commitMessage,
        modelUsed: routerResult.modelUsed,
        keyMasked: routerResult.keyMasked,
        tokensTotal: routerResult.tokensTotal,
        latencyMs: routerResult.latencyMs,
        fallbackUsed: routerResult.fallbackUsed,
        beforeSnippet: patched.beforeBlock,
        afterSnippet: patched.afterBlock,
        attempts: routerResult.attempts,
      });
    });
    return {
      ok: false,
      committed: false,
      repoFullName: repo.fullName,
      branch: repo.defaultBranch,
      readmePath: repo.readmePath,
      mode: repo.mode,
      commitMessage,
      beforeBlock: patched.beforeBlock,
      afterBlock: patched.afterBlock,
      changed: patched.changed,
      demoCheck,
      routerResult,
      commitSha: null,
      commitUrl: null,
      commitError: errMsg,
    };
  }

  const putJson = (await putRes.json()) as {
    commit?: { sha?: string; html_url?: string };
  };
  const commitSha = putJson.commit?.sha ?? null;
  const commitUrl = putJson.commit?.html_url ?? null;

  await updateState((s) => {
    const nowIso = new Date().toISOString();
    const target = s.repos.find((r) => r.id === resolvedRepoId);
    if (target) {
      target.lastUpdatedAt = nowIso;
      target.lastCommitSha = commitSha;
      target.lastCommitUrl = commitUrl;
      target.totalCommits += 1;
      if (demoCheck) {
        target.lastDemoStatus = demoCheck.status;
        target.lastDemoLatencyMs = demoCheck.latencyMs;
      }
    }
    s.settings.nextRepoCursor += 1;
    if (options.triggerSource === "cron") {
      s.settings.lastCronRunAt = nowIso;
    }
    appendActivity(s, {
      type: "commit",
      status: routerResult.fallbackUsed ? "warning" : "success",
      repoFullName: repo.fullName,
      mode: repo.mode,
      summary: `Committed ${repo.mode} update to ${repo.fullName} (${options.triggerSource}) via ${routerResult.modelUsed}`,
      commitSha,
      commitUrl,
      commitMessage,
      modelUsed: routerResult.modelUsed,
      keyMasked: routerResult.keyMasked,
      tokensTotal: routerResult.tokensTotal,
      latencyMs: routerResult.latencyMs,
      fallbackUsed: routerResult.fallbackUsed,
      beforeSnippet: patched.beforeBlock,
      afterSnippet: patched.afterBlock,
      attempts: routerResult.attempts,
    });
  });

  return {
    ok: true,
    committed: true,
    repoFullName: repo.fullName,
    branch: repo.defaultBranch,
    readmePath: repo.readmePath,
    mode: repo.mode,
    commitMessage,
    beforeBlock: patched.beforeBlock,
    afterBlock: patched.afterBlock,
    changed: true,
    demoCheck,
    routerResult,
    commitSha,
    commitUrl,
    warning,
  };
}
