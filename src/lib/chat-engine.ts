import {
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

export async function tryLocalZeroTokenCommand(
  message: string,
  state: PersistedState,
): Promise<ChatResponsePayload | null> {
  const clean = message.trim().toLowerCase();
  const keys = getPublicGroqKeys(state);
  const healthyKeys = keys.filter((k) => k.enabled && k.status === "healthy").length;
  const activeModels = state.models.filter((m) => m.enabled && m.available);

  const mkLocal = (reply: string): ChatResponsePayload => ({
    ok: true,
    reply,
    zeroTokenLocal: true,
    modelUsed: "local-router (0 tokens)",
    keyMasked: "none",
    tokensTotal: 0,
    latencyMs: 1,
    fallbackUsed: false,
    proposedAction: null,
    attempts: [],
  });

  if (/^(help|commands|\?)$/.test(clean)) {
    return mkLocal(
      [
        "Zero-token commands:",
        "- `status` — key pool, models, GitHub link & daily count",
        "- `repos` — list connected repositories",
        "- `history` — show last 5 activities",
        "- `pause` / `resume` — toggle daily automation",
        "- `sync models` — refresh live Groq model list",
        "",
        "Or ask naturally, e.g.: \"Commit a health note to my-app\".",
      ].join("\n"),
    );
  }

  if (/^(status|health|keys|models)$/.test(clean)) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const commitsToday = state.activities.filter(
      (a) => a.type === "commit" && a.status === "success" && a.timestamp.slice(0, 10) === todayIso,
    ).length;
    return mkLocal(
      [
        `Automation: ${state.settings.automationEnabled ? "Active" : "Paused"} (${commitsToday}/${state.settings.maxCommitsPerDay} commits today)`,
        `GitHub: ${state.settings.githubUsername ? `@${state.settings.githubUsername}` : "Not connected"}`,
        `Groq keys: ${healthyKeys}/${keys.length} healthy`,
        `Models: ${activeModels.map((m) => m.id).join(", ") || "none"}`,
      ].join("\n"),
    );
  }

  if (/^(repos|list repos|show repos)$/.test(clean)) {
    if (state.repos.length === 0) {
      return mkLocal("No repositories added yet. Go to Repositories to import from GitHub or add one manually.");
    }
    const lines = state.repos.slice(0, 12).map(
      (r) => `- ${r.fullName} (${r.defaultBranch}, ${r.mode}, ${r.enabled ? "active" : "paused"})`,
    );
    return mkLocal(`Connected repos (${state.repos.length}):\n${lines.join("\n")}`);
  }

  if (/^(history|recent|logs)$/.test(clean)) {
    if (state.activities.length === 0) {
      return mkLocal("No activity logged yet.");
    }
    const lines = state.activities.slice(0, 5).map(
      (a) => `- [${a.type}] ${a.summary} (${a.tokensTotal} tok)`,
    );
    return mkLocal(`Recent activity:\n${lines.join("\n")}`);
  }

  if (/^(pause|pause automation|stop automation)$/.test(clean)) {
    await updateState((s) => {
      s.settings.automationEnabled = false;
    });
    return mkLocal("Automation paused. Type `resume` anytime to re-enable.");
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
        : `Sync failed: ${sync.error ?? "Unknown error"}`,
    );
  }

  return null;
}

export function extractActionProposal(
  rawText: string,
  state: PersistedState,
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
    if (parsed.type !== "commit" && parsed.type !== "dry-run") {
      return { cleanReply, proposedAction: null };
    }
    const targetName = (parsed.repo ?? "").toLowerCase().trim();
    const matchedRepo = state.repos.find(
      (r) =>
        r.fullName.toLowerCase() === targetName ||
        r.repo.toLowerCase() === targetName,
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
}): Promise<ChatResponsePayload> {
  const state = await loadState();
  const local = await tryLocalZeroTokenCommand(params.message, state);
  if (local) return local;

  const trimmedHistory = trimChatMemory(params.history);
  const compactRepos = state.repos.length
    ? state.repos
        .slice(0, 10)
        .map((r) => `${r.fullName} (${r.defaultBranch}, ${r.mode})`)
        .join("; ")
    : "none";

  const systemPrompt = [
    "You are GreenPulse AI, a terse, token-efficient GitHub README assistant.",
    `User GitHub: ${state.settings.githubUsername ? `@${state.settings.githubUsername}` : "not connected"}.`,
    `Repos: ${compactRepos}.`,
    "Modes: health-digest, til-insight, changelog-brief, roadmap-note, profile-sync.",
    "Rules:",
    "- Answer in 1-3 short lines. No fluff, no emojis.",
    "- If the user asks to commit/push/update a README but repo or note is unclear, ask which repo and what short note/mode to push.",
    "- If repo AND update intent are clear (and repo exists in Repos list), end your reply with:",
    '  [[ACTION:{"type":"commit","repo":"owner/name","mode":"health-digest","note":"short note"}]]',
    '  (use "dry-run" if they only asked to preview).',
  ].join("\n");

  const memoryLines = trimmedHistory.map((m) => `${m.role === "user" ? "U" : "A"}: ${m.content}`);
  const userPrompt = [
    ...(memoryLines.length > 0 ? ["Recent chat:", ...memoryLines, ""] : []),
    `U: ${params.message.trim().slice(0, 400)}`,
  ].join("\n");

  const preferredModelId =
    params.modelId && params.modelId !== "auto" ? params.modelId : undefined;

  const routerResult = await runGroqWithFailover({
    systemPrompt,
    userPrompt,
    preferredModelId,
    maxTokens: 260,
    temperature: 0.4,
    fallbackText: "All Groq keys/models are temporarily cooling down. Try `status`, `repos`, or retry shortly.",
  });

  const { cleanReply, proposedAction } = extractActionProposal(routerResult.text, state);

  await updateState((s) => {
    appendActivity(s, {
      type: "router-test",
      status: routerResult.ok ? (routerResult.fallbackUsed ? "warning" : "info") : "error",
      repoFullName: proposedAction?.repoFullName ?? null,
      mode: proposedAction?.mode ?? null,
      summary: `Chat turn via ${routerResult.modelUsed || "none"} (${routerResult.tokensTotal} tok${proposedAction ? `, proposed ${proposedAction.type}` : ""})`,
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
