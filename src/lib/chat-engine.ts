import {
  ChatContextSnapshot,
  ChatHistoryMessage,
  ChatProposedAction,
  ChatResponsePayload,
  PersistedState,
  UpdateMode,
} from "./types";
import { appendActivity, getPublicGroqKeys, loadState, updateState } from "./store";
import { runGroqWithFailover, syncGroqModelsLive } from "./groq-router";

const VALID_MODES = new Set<UpdateMode>([
  "health-digest",
  "til-insight",
  "changelog-brief",
  "roadmap-note",
  "profile-sync",
]);

const MAX_HISTORY_MESSAGES = 6;
const MAX_MESSAGE_CHARS = 320;

export function trimChatMemory(history: ChatHistoryMessage[]): ChatHistoryMessage[] {
  return history
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({
      role: m.role,
      content: m.content.trim().slice(0, MAX_MESSAGE_CHARS),
    }))
    .filter((m) => m.content.length > 0);
}

interface MergedContext {
  githubUsername: string | null;
  automationEnabled: boolean;
  commitsToday: number;
  plannedToday: number;
  minCommitsPerDay: number;
  maxCommitsPerDay: number;
  repos: Array<{
    id: string;
    fullName: string;
    defaultBranch: string;
    mode: UpdateMode;
    enabled: boolean;
    language: string;
    totalCommits: number;
    lastUpdatedAt: string | null;
  }>;
  recentActivities: Array<{
    type: string;
    status: string;
    summary: string;
    timestamp: string;
    repoFullName: string | null;
  }>;
}

function mergeContext(state: PersistedState, clientCtx?: ChatContextSnapshot): MergedContext {
  const todayIso = new Date().toISOString().slice(0, 10);
  const serverCommitsToday = state.activities.filter(
    (a) => a.type === "commit" && a.status === "success" && a.timestamp.slice(0, 10) === todayIso,
  ).length;

  const repos =
    state.repos.length > 0
      ? state.repos.map((r) => ({
          id: r.id,
          fullName: r.fullName,
          defaultBranch: r.defaultBranch,
          mode: r.mode,
          enabled: r.enabled,
          language: r.language,
          totalCommits: r.totalCommits,
          lastUpdatedAt: r.lastUpdatedAt,
        }))
      : (clientCtx?.repos ?? []);

  const recentActivities =
    state.activities.length > 0
      ? state.activities.slice(0, 8).map((a) => ({
          type: a.type,
          status: a.status,
          summary: a.summary,
          timestamp: a.timestamp,
          repoFullName: a.repoFullName,
        }))
      : (clientCtx?.recentActivities ?? []);

  return {
    githubUsername: state.settings.githubUsername ?? clientCtx?.githubUsername ?? null,
    automationEnabled:
      state.repos.length > 0
        ? state.settings.automationEnabled
        : (clientCtx?.automationEnabled ?? state.settings.automationEnabled),
    commitsToday: Math.max(serverCommitsToday, clientCtx?.commitsToday ?? 0),
    plannedToday:
      state.settings.dailyPlan?.targetCommits ??
      clientCtx?.plannedToday ??
      state.settings.maxCommitsPerDay,
    minCommitsPerDay: state.settings.minCommitsPerDay,
    maxCommitsPerDay: state.settings.maxCommitsPerDay,
    repos,
    recentActivities,
  };
}

export async function tryLocalZeroTokenCommand(
  message: string,
  state: PersistedState,
  clientCtx?: ChatContextSnapshot,
): Promise<ChatResponsePayload | null> {
  const clean = message.trim().toLowerCase();
  const ctx = mergeContext(state, clientCtx);
  const keys = getPublicGroqKeys(state);
  const healthyKeys = keys.filter((k) => k.enabled && k.status === "healthy").length;
  const activeModels = state.models.filter((m) => m.enabled && m.available);

  const mkLocal = (reply: string, proposedAction: ChatProposedAction | null = null): ChatResponsePayload => ({
    ok: true,
    reply,
    zeroTokenLocal: true,
    modelUsed: "local (0 tokens)",
    keyMasked: "none",
    tokensTotal: 0,
    latencyMs: 1,
    fallbackUsed: false,
    proposedAction,
    attempts: [],
  });

  if (/^(help|commands|\?)$/.test(clean)) {
    return mkLocal(
      [
        "Instant commands (0 AI tokens):",
        "• status — keys, models, GitHub & today's plan",
        "• repos — list all connected repositories",
        "• history / activity — last 6 commits & events",
        "• pause / resume — toggle automatic commits",
        "• sync models — refresh active Groq models",
        "• commit random — propose a random commit now",
        "",
        "Or ask anything naturally — e.g. \"Push a clean TypeScript tip to my-app\".",
      ].join("\n"),
    );
  }

  if (/^(status|health|keys|models|plan|schedule)$/.test(clean)) {
    const hours = state.settings.dailyPlan?.plannedHours?.map((h) => `${String(h).padStart(2, "0")}:00`).join(", ");
    return mkLocal(
      [
        `Automation: ${ctx.automationEnabled ? "Active" : "Paused"}`,
        `Today: ${ctx.commitsToday} / ${ctx.plannedToday} random commits (range ${ctx.minCommitsPerDay}–${ctx.maxCommitsPerDay}/day)`,
        ...(hours ? [`Random slots: ${hours}`] : []),
        `GitHub: ${ctx.githubUsername ? `@${ctx.githubUsername}` : "Not connected"} · ${ctx.repos.length} repo(s)`,
        `Groq AI: ${healthyKeys}/${keys.length} healthy keys · ${activeModels.length} active model(s)`,
      ].join("\n"),
    );
  }

  if (/^(repos|list repos|show repos|my repos)$/.test(clean)) {
    if (ctx.repos.length === 0) {
      return mkLocal("No repositories connected yet. Open Settings → connect GitHub token, or click Sync All Repos in the Repos tab.");
    }
    const lines = ctx.repos.slice(0, 15).map(
      (r) => `• ${r.fullName} — ${r.mode} · ${r.enabled ? "active" : "paused"} (${r.totalCommits} commits)`,
    );
    return mkLocal(`Connected repos (${ctx.repos.length}):\n${lines.join("\n")}`);
  }

  if (/^(history|recent|logs|activity|commits)$/.test(clean)) {
    if (ctx.recentActivities.length === 0) {
      return mkLocal("No activity logged yet. Click 'Commit Random Now' on Overview or ask me to push one.");
    }
    const lines = ctx.recentActivities.slice(0, 6).map(
      (a) => `• [${a.type}] ${a.summary}`,
    );
    return mkLocal(`Recent activity:\n${lines.join("\n")}`);
  }

  if (/^(commit random|random commit|push random)$/.test(clean)) {
    const enabled = ctx.repos.filter((r) => r.enabled);
    if (enabled.length === 0) {
      return mkLocal("No enabled repos available yet. Connect GitHub in Settings and sync your repos first.");
    }
    const chosen = enabled[Math.floor(Math.random() * enabled.length)]!;
    return mkLocal(
      `Ready to push a random README update to ${chosen.fullName}. Click Preview or Confirm & Push below.`,
      {
        type: "random-commit",
        repoId: chosen.id,
        repoFullName: chosen.fullName,
        branch: chosen.defaultBranch,
        mode: chosen.mode,
        customNote: "",
      },
    );
  }

  if (/^(pause|pause automation|stop automation)$/.test(clean)) {
    await updateState((s) => {
      s.settings.automationEnabled = false;
    });
    return mkLocal("Automation paused. Type `resume` anytime to turn it back on.");
  }

  if (/^(resume|resume automation|start automation)$/.test(clean)) {
    await updateState((s) => {
      s.settings.automationEnabled = true;
    });
    return mkLocal("Automation resumed.");
  }

  if (/^sync models$/.test(clean)) {
    const sync = await syncGroqModelsLive();
    return mkLocal(
      sync.ok
        ? `Synced ${sync.discovered.length} active Groq chat models.`
        : `Model sync failed: ${sync.error ?? "Unknown error"}`,
    );
  }

  return null;
}

export function extractActionProposal(
  rawText: string,
  repos: Array<{ id: string; fullName: string; defaultBranch: string; mode: UpdateMode }>,
): { cleanReply: string; proposedAction: ChatProposedAction | null } {
  const match = rawText.match(/\[\[ACTION:(\{[\s\S]*?\})\]\]/);
  if (!match || !match[1]) {
    return { cleanReply: rawText.trim(), proposedAction: null };
  }
  const cleanReply = rawText.replace(match[0], "").trim();
  try {
    const parsed = JSON.parse(match[1]) as {
      type?: string;
      repo?: string;
      mode?: string;
      note?: string;
    };
    if (parsed.type === "random-commit") {
      const first = repos[0];
      if (!first) return { cleanReply, proposedAction: null };
      const chosen = repos[Math.floor(Math.random() * repos.length)] ?? first;
      return {
        cleanReply: cleanReply || `Ready to push a random update to ${chosen.fullName}.`,
        proposedAction: {
          type: "random-commit",
          repoId: chosen.id,
          repoFullName: chosen.fullName,
          branch: chosen.defaultBranch,
          mode: chosen.mode,
          customNote: (parsed.note ?? "").trim().slice(0, 220),
        },
      };
    }
    if (parsed.type !== "commit" && parsed.type !== "dry-run") {
      return { cleanReply, proposedAction: null };
    }
    const targetName = (parsed.repo ?? "").toLowerCase().trim();
    const matchedRepo = repos.find(
      (r) =>
        r.fullName.toLowerCase() === targetName ||
        r.fullName.split("/")[1]?.toLowerCase() === targetName,
    );
    if (!matchedRepo) {
      return { cleanReply, proposedAction: null };
    }
    const mode: UpdateMode =
      parsed.mode && VALID_MODES.has(parsed.mode as UpdateMode)
        ? (parsed.mode as UpdateMode)
        : matchedRepo.mode;
    return {
      cleanReply: cleanReply || `Ready to ${parsed.type} ${matchedRepo.fullName}. Confirm below.`,
      proposedAction: {
        type: parsed.type,
        repoId: matchedRepo.id,
        repoFullName: matchedRepo.fullName,
        branch: matchedRepo.defaultBranch,
        mode,
        customNote: (parsed.note ?? "").trim().slice(0, 220),
      },
    };
  } catch {
    return { cleanReply, proposedAction: null };
  }
}

export async function runCommandChat(params: {
  message: string;
  history: ChatHistoryMessage[];
  modelId?: string;
  context?: ChatContextSnapshot;
}): Promise<ChatResponsePayload> {
  const state = await loadState();
  const local = await tryLocalZeroTokenCommand(params.message, state, params.context);
  if (local) return local;

  const ctx = mergeContext(state, params.context);
  const trimmedHistory = trimChatMemory(params.history);

  const compactRepos = ctx.repos.length
    ? ctx.repos
        .slice(0, 12)
        .map((r) => `${r.fullName}(${r.defaultBranch},${r.mode},${r.totalCommits}c)`)
        .join("; ")
    : "none";

  const compactRecent = ctx.recentActivities.length
    ? ctx.recentActivities
        .slice(0, 5)
        .map((a) => `${a.type}:${a.summary.slice(0, 60)}`)
        .join(" | ")
    : "none";

  const systemPrompt = [
    "You are GreenPulse AI, a smart, concise GitHub README assistant.",
    `User: ${ctx.githubUsername ? `@${ctx.githubUsername}` : "not connected"}.`,
    `Automation: ${ctx.automationEnabled ? "active" : "paused"}, today ${ctx.commitsToday}/${ctx.plannedToday} commits (random range ${ctx.minCommitsPerDay}-${ctx.maxCommitsPerDay}/day).`,
    `Repos: ${compactRepos}.`,
    `Recent activity: ${compactRecent}.`,
    "Rules:",
    "- Reply naturally, directly, and concisely (max 4 short lines). Match English or Hinglish to the user.",
    "- If asked about status, commits, repos, or history, answer accurately from the facts above.",
    "- If asked to push/commit/update a repo randomly, append: [[ACTION:{\"type\":\"random-commit\"}]]",
    "- If asked to commit/preview a specific repo from Repos, append: [[ACTION:{\"type\":\"commit\",\"repo\":\"owner/name\",\"mode\":\"health-digest\",\"note\":\"short note\"}]] (use \"dry-run\" for preview).",
    "- Never invent fake repos or fake commits.",
  ].join("\n");

  const memoryLines = trimmedHistory.map((m) => `${m.role === "user" ? "U" : "A"}: ${m.content}`);
  const userPrompt = [
    ...(memoryLines.length > 0 ? ["Recent chat:", ...memoryLines, ""] : []),
    `U: ${params.message.trim().slice(0, 450)}`,
  ].join("\n");

  const preferredModelId =
    params.modelId && params.modelId !== "auto" ? params.modelId : undefined;

  const routerResult = await runGroqWithFailover({
    systemPrompt,
    userPrompt,
    preferredModelId,
    maxTokens: 320,
    temperature: 0.45,
    fallbackText: "All Groq keys/models are temporarily cooling down. Use `status`, `repos`, or `commit random` at 0 tokens.",
  });

  const { cleanReply, proposedAction } = extractActionProposal(routerResult.text, ctx.repos);

  await updateState((s) => {
    appendActivity(s, {
      type: "router-test",
      status: routerResult.ok ? (routerResult.fallbackUsed ? "warning" : "info") : "error",
      repoFullName: proposedAction?.repoFullName ?? null,
      mode: proposedAction?.mode ?? null,
      summary: `AI Chat via ${routerResult.modelUsed || "none"} (${routerResult.tokensTotal} tok${proposedAction ? `, proposed ${proposedAction.type}` : ""})`,
      commitSha: null,
      commitUrl: null,
      commitMessage: null,
      modelUsed: routerResult.modelUsed || null,
      keyMasked: routerResult.keyMasked || null,
      tokensTotal: routerResult.tokensTotal,
      latencyMs: routerResult.latencyMs,
      fallbackUsed: routerResult.fallbackUsed,
      beforeSnippet: null,
      afterSnippet: cleanReply.slice(0, 300),
      attempts: routerResult.attempts,
    });
  });

  return {
    ok: routerResult.ok,
    reply: cleanReply,
    zeroTokenLocal: false,
    modelUsed: routerResult.modelUsed,
    keyMasked: routerResult.keyMasked,
    tokensTotal: routerResult.tokensTotal,
    latencyMs: routerResult.latencyMs,
    fallbackUsed: routerResult.fallbackUsed,
    proposedAction,
    attempts: routerResult.attempts,
    error: routerResult.error,
  };
}
