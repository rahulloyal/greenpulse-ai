import {
  AttemptTrace,
  GroqModelConfig,
  PersistedState,
  RouterResult,
} from "./types";
import {
  appendActivity,
  DEFAULT_GROQ_MODELS,
  getOrInitKeyState,
  resolveAllGroqKeys,
  updateState,
} from "./store";

const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODELS_URL = "https://api.groq.com/openai/v1/models";

const EXCLUDED_MODEL_PATTERNS = [
  /whisper/i,
  /tts/i,
  /orpheus/i,
  /guard/i,
  /safeguard/i,
  /embed/i,
  /audio/i,
  /playai/i,
];

export interface GroqRouterOptions {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  fallbackText?: string;
  preferredModelId?: string;
  maxAttempts?: number;
  timeBudgetMs?: number;
}

function parseIntHeader(headers: Headers, name: string): number | null {
  const val = headers.get(name);
  if (!val) return null;
  const parsed = Number.parseInt(val, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseRetryAfterSeconds(headers: Headers, fallbackSec = 45): number {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const asNum = Number.parseFloat(retryAfter);
    if (Number.isFinite(asNum) && asNum > 0) {
      return Math.min(Math.ceil(asNum), 3600);
    }
    const asDate = Date.parse(retryAfter);
    if (Number.isFinite(asDate)) {
      const delta = Math.ceil((asDate - Date.now()) / 1000);
      if (delta > 0) return Math.min(delta, 3600);
    }
  }
  const resetReq = headers.get("x-ratelimit-reset-requests");
  if (resetReq) {
    const sec = parseDurationToSeconds(resetReq);
    if (sec && sec > 0) return Math.min(sec, 3600);
  }
  const resetTok = headers.get("x-ratelimit-reset-tokens");
  if (resetTok) {
    const sec = parseDurationToSeconds(resetTok);
    if (sec && sec > 0) return Math.min(sec, 3600);
  }
  return fallbackSec;
}

function parseDurationToSeconds(raw: string): number | null {
  let total = 0;
  let matched = false;
  const h = raw.match(/([\d.]+)h/);
  const m = raw.match(/([\d.]+)m(?!s)/);
  const s = raw.match(/([\d.]+)s/);
  const ms = raw.match(/([\d.]+)ms/);
  if (h) {
    total += Number(h[1]) * 3600;
    matched = true;
  }
  if (m) {
    total += Number(m[1]) * 60;
    matched = true;
  }
  if (s) {
    total += Number(s[1]);
    matched = true;
  }
  if (ms) {
    total += Number(ms[1]) / 1000;
    matched = true;
  }
  return matched ? Math.ceil(total) : null;
}

function pairKey(keyId: string, modelId: string): string {
  return `${keyId}::${modelId}`;
}

function cleanExpiredCooldowns(state: PersistedState, now: number): void {
  for (const [k, until] of Object.entries(state.pairCooldowns)) {
    if (new Date(until).getTime() <= now) {
      delete state.pairCooldowns[k];
    }
  }
  for (const rt of Object.values(state.keyStates)) {
    if (rt.status === "cooldown" && rt.cooldownUntil && new Date(rt.cooldownUntil).getTime() <= now) {
      rt.status = "healthy";
      rt.cooldownUntil = null;
    }
  }
  for (const model of state.models) {
    if (model.cooldownUntil && new Date(model.cooldownUntil).getTime() <= now) {
      model.cooldownUntil = null;
    }
  }
}

export function extractErrorMessage(bodyText: string, status: number): string {
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    if (parsed.error?.message) return parsed.error.message.slice(0, 220);
  } catch {
    // ignore JSON error
  }
  return bodyText.slice(0, 180).trim() || `HTTP ${status}`;
}

export function buildCandidateOrder(
  models: GroqModelConfig[],
  preferredModelId?: string,
): GroqModelConfig[] {
  const active = models
    .filter((m) => m.enabled && m.available)
    .sort((a, b) => a.priority - b.priority);
  if (!preferredModelId) return active;
  const preferred = active.find((m) => m.id === preferredModelId);
  if (!preferred) return active;
  return [preferred, ...active.filter((m) => m.id !== preferredModelId)];
}

function stripReasoningArtifacts(text: string): string {
  // Remove optional <think>...</think> blocks produced by reasoning models
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export async function runGroqWithFailover(
  options: GroqRouterOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<RouterResult> {
  const startAll = Date.now();
  const attempts: AttemptTrace[] = [];

  // Read snapshot of keys, models, and cursor under queue
  const snapshot = await updateState((state) => {
    const now = Date.now();
    cleanExpiredCooldowns(state, now);
    const allKeys = resolveAllGroqKeys(state);
    const enabledKeys = allKeys.filter((k) => {
      if (!k.enabled) return false;
      const rt = state.keyStates[k.id];
      return rt?.status !== "invalid";
    });
    const candidateModels = buildCandidateOrder(state.models, options.preferredModelId);
    const startCursor = state.settings.nextKeyCursor;
    if (enabledKeys.length > 0) {
      state.settings.nextKeyCursor = (state.settings.nextKeyCursor + 1) % enabledKeys.length;
    }
    return {
      enabledKeys,
      candidateModels,
      startCursor,
      pairCooldowns: { ...state.pairCooldowns },
      maxAttempts: options.maxAttempts ?? state.settings.maxRouterAttempts,
      timeBudgetMs: options.timeBudgetMs ?? state.settings.routerTimeBudgetMs,
      enableTemplateFallback: state.settings.enableTemplateFallback,
    };
  });

  if (snapshot.enabledKeys.length === 0) {
    const fallbackText = snapshot.enableTemplateFallback ? options.fallbackText : undefined;
    if (fallbackText) {
      return {
        ok: true,
        text: fallbackText,
        modelUsed: "template-fallback",
        keyId: "none",
        keyMasked: "n/a",
        tokensPrompt: 0,
        tokensCompletion: 0,
        tokensTotal: 0,
        latencyMs: Date.now() - startAll,
        fallbackUsed: true,
        attempts,
        error: "No active Groq API keys configured; used template fallback.",
      };
    }
    return {
      ok: false,
      text: "",
      modelUsed: "",
      keyId: "",
      keyMasked: "",
      tokensPrompt: 0,
      tokensCompletion: 0,
      tokensTotal: 0,
      latencyMs: Date.now() - startAll,
      fallbackUsed: false,
      attempts,
      error: "No active Groq API keys available. Add keys in GROQ_API_KEYS or AI Router.",
    };
  }

  if (snapshot.candidateModels.length === 0) {
    return {
      ok: false,
      text: "",
      modelUsed: "",
      keyId: "",
      keyMasked: "",
      tokensPrompt: 0,
      tokensCompletion: 0,
      tokensTotal: 0,
      latencyMs: Date.now() - startAll,
      fallbackUsed: false,
      attempts,
      error: "No enabled Groq models available. Sync models from AI Router.",
    };
  }

  // Rotate starting key so traffic spreads naturally across available keys
  const rotatedKeys = snapshot.enabledKeys.map((_, idx) => {
    const targetIdx = (snapshot.startCursor + idx) % snapshot.enabledKeys.length;
    return snapshot.enabledKeys[targetIdx]!;
  });

  const maxAttempts = Math.max(1, Math.min(snapshot.maxAttempts, 30));
  const deadKeys = new Set<string>();
  const deadModels = new Set<string>();
  const pairUpdates: Record<string, string> = {};
  const keyUpdates: Array<{
    keyId: string;
    outcome: "success" | "rate_limited" | "invalid_key" | "error";
    tokens: number;
    error: string | null;
    cooldownUntil: string | null;
    remainingRequests: number | null;
    limitRequests: number | null;
    remainingTokens: number | null;
    limitTokens: number | null;
  }> = [];
  const modelUpdates: Array<{
    modelId: string;
    outcome: "success" | "rate_limited" | "model_unavailable" | "error";
    tokens: number;
    latencyMs: number;
    error: string | null;
    cooldownUntil: string | null;
  }> = [];

  let attemptCounter = 0;
  let lastError = "All Groq key/model combinations were exhausted.";

  const flushUpdates = async (): Promise<void> => {
    if (keyUpdates.length === 0 && modelUpdates.length === 0 && Object.keys(pairUpdates).length === 0) {
      return;
    }
    await updateState((state) => {
      const nowIso = new Date().toISOString();
      for (const [pk, until] of Object.entries(pairUpdates)) {
        state.pairCooldowns[pk] = until;
      }
      for (const ku of keyUpdates) {
        const rt = getOrInitKeyState(state, ku.keyId);
        rt.requests += 1;
        rt.lastUsedAt = nowIso;
        if (ku.remainingRequests !== null) rt.remainingRequests = ku.remainingRequests;
        if (ku.limitRequests !== null) rt.limitRequests = ku.limitRequests;
        if (ku.remainingTokens !== null) rt.remainingTokens = ku.remainingTokens;
        if (ku.limitTokens !== null) rt.limitTokens = ku.limitTokens;
        if (ku.outcome === "success") {
          rt.successes += 1;
          rt.tokensUsed += ku.tokens;
          rt.status = "healthy";
          rt.lastError = null;
          rt.cooldownUntil = null;
        } else if (ku.outcome === "rate_limited") {
          rt.rateLimitHits += 1;
          rt.errors += 1;
          rt.status = "cooldown";
          rt.lastError = ku.error;
          rt.cooldownUntil = ku.cooldownUntil;
        } else if (ku.outcome === "invalid_key") {
          rt.errors += 1;
          rt.status = "invalid";
          rt.lastError = ku.error;
        } else {
          rt.errors += 1;
          rt.lastError = ku.error;
        }
      }
      for (const mu of modelUpdates) {
        const m = state.models.find((item) => item.id === mu.modelId);
        if (!m) continue;
        m.requests += 1;
        m.lastUsedAt = nowIso;
        if (mu.outcome === "success") {
          m.successes += 1;
          m.tokensUsed += mu.tokens;
          m.avgLatencyMs =
            m.successes === 1
              ? mu.latencyMs
              : Math.round((m.avgLatencyMs * (m.successes - 1) + mu.latencyMs) / m.successes);
          m.lastError = null;
          m.cooldownUntil = null;
          m.available = true;
        } else if (mu.outcome === "rate_limited") {
          m.rateLimitHits += 1;
          m.errors += 1;
          m.lastError = mu.error;
          if (mu.cooldownUntil) m.cooldownUntil = mu.cooldownUntil;
        } else if (mu.outcome === "model_unavailable") {
          m.errors += 1;
          m.available = false;
          m.lastError = mu.error;
        } else {
          m.errors += 1;
          m.lastError = mu.error;
        }
      }
    });
  };

  // Outer loop: model priority chain (highest quality first)
  // Inner loop: rotate across healthy keys for each model before stepping down to the next model
  outer: for (const model of snapshot.candidateModels) {
    if (deadModels.has(model.id)) continue;

    for (const key of rotatedKeys) {
      if (deadKeys.has(key.id)) continue;
      if (attemptCounter >= maxAttempts) break outer;
      if (Date.now() - startAll >= snapshot.timeBudgetMs) {
        lastError = `Time budget exceeded (${snapshot.timeBudgetMs}ms).`;
        break outer;
      }

      const pk = pairKey(key.id, model.id);
      const cooldownIso = snapshot.pairCooldowns[pk];
      if (cooldownIso && new Date(cooldownIso).getTime() > Date.now()) {
        attempts.push({
          attempt: attemptCounter + 1,
          keyId: key.id,
          keyMasked: key.masked,
          modelId: model.id,
          status: "skipped_cooldown",
          httpStatus: null,
          latencyMs: 0,
          retryAfterSec: Math.ceil((new Date(cooldownIso).getTime() - Date.now()) / 1000),
          message: "Skipped due to active cooldown window.",
          remainingRequests: null,
          remainingTokens: null,
          timestamp: new Date().toISOString(),
        });
        continue;
      }

      attemptCounter += 1;
      const callStart = Date.now();
      const controller = new AbortController();
      const remainingBudget = Math.max(2500, snapshot.timeBudgetMs - (Date.now() - startAll));
      const timeoutId = setTimeout(() => controller.abort(), Math.min(12000, remainingBudget));

      try {
        const res = await fetchImpl(GROQ_CHAT_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: model.id,
            messages: [
              { role: "system", content: options.systemPrompt },
              { role: "user", content: options.userPrompt },
            ],
            max_tokens: options.maxTokens ?? 420,
            temperature: options.temperature ?? 0.65,
          }),
          signal: controller.signal,
          cache: "no-store",
        });

        const latencyMs = Date.now() - callStart;
        const remainingRequests = parseIntHeader(res.headers, "x-ratelimit-remaining-requests");
        const limitRequests = parseIntHeader(res.headers, "x-ratelimit-limit-requests");
        const remainingTokens = parseIntHeader(res.headers, "x-ratelimit-remaining-tokens");
        const limitTokens = parseIntHeader(res.headers, "x-ratelimit-limit-tokens");

        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
          };
          const rawText = data.choices?.[0]?.message?.content ?? "";
          const cleaned = stripReasoningArtifacts(rawText);
          if (!cleaned) {
            lastError = `Model ${model.id} returned empty text.`;
            attempts.push({
              attempt: attemptCounter,
              keyId: key.id,
              keyMasked: key.masked,
              modelId: model.id,
              status: "error",
              httpStatus: res.status,
              latencyMs,
              retryAfterSec: null,
              message: lastError,
              remainingRequests,
              remainingTokens,
              timestamp: new Date().toISOString(),
            });
            modelUpdates.push({
              modelId: model.id,
              outcome: "error",
              tokens: 0,
              latencyMs,
              error: lastError,
              cooldownUntil: null,
            });
            continue;
          }

          const tokensPrompt = data.usage?.prompt_tokens ?? 0;
          const tokensCompletion = data.usage?.completion_tokens ?? 0;
          const tokensTotal = data.usage?.total_tokens ?? tokensPrompt + tokensCompletion;

          attempts.push({
            attempt: attemptCounter,
            keyId: key.id,
            keyMasked: key.masked,
            modelId: model.id,
            status: "success",
            httpStatus: res.status,
            latencyMs,
            retryAfterSec: null,
            message: `Succeeded on ${model.id} via ${key.masked}`,
            remainingRequests,
            remainingTokens,
            timestamp: new Date().toISOString(),
          });

          keyUpdates.push({
            keyId: key.id,
            outcome: "success",
            tokens: tokensTotal,
            error: null,
            cooldownUntil: null,
            remainingRequests,
            limitRequests,
            remainingTokens,
            limitTokens,
          });
          modelUpdates.push({
            modelId: model.id,
            outcome: "success",
            tokens: tokensTotal,
            latencyMs,
            error: null,
            cooldownUntil: null,
          });

          await flushUpdates();
          return {
            ok: true,
            text: cleaned,
            modelUsed: model.id,
            keyId: key.id,
            keyMasked: key.masked,
            tokensPrompt,
            tokensCompletion,
            tokensTotal,
            latencyMs: Date.now() - startAll,
            fallbackUsed: attempts.length > 1,
            attempts,
          };
        }

        const bodyText = await res.text();
        const errMsg = extractErrorMessage(bodyText, res.status);
        lastError = errMsg;

        if (res.status === 429) {
          const retryAfterSec = parseRetryAfterSeconds(res.headers, 60);
          const cooldownUntil = new Date(Date.now() + retryAfterSec * 1000).toISOString();
          pairUpdates[pk] = cooldownUntil;
          attempts.push({
            attempt: attemptCounter,
            keyId: key.id,
            keyMasked: key.masked,
            modelId: model.id,
            status: "rate_limited",
            httpStatus: 429,
            latencyMs,
            retryAfterSec,
            message: `Rate limit hit (${errMsg}). Cooling down ${retryAfterSec}s & rotating.`,
            remainingRequests,
            remainingTokens,
            timestamp: new Date().toISOString(),
          });
          keyUpdates.push({
            keyId: key.id,
            outcome: "rate_limited",
            tokens: 0,
            error: errMsg,
            cooldownUntil,
            remainingRequests,
            limitRequests,
            remainingTokens,
            limitTokens,
          });
          modelUpdates.push({
            modelId: model.id,
            outcome: "rate_limited",
            tokens: 0,
            latencyMs,
            error: errMsg,
            cooldownUntil: null,
          });
          continue;
        }

        if (res.status === 401 || res.status === 403) {
          deadKeys.add(key.id);
          attempts.push({
            attempt: attemptCounter,
            keyId: key.id,
            keyMasked: key.masked,
            modelId: model.id,
            status: "invalid_key",
            httpStatus: res.status,
            latencyMs,
            retryAfterSec: null,
            message: `Invalid/unauthorized key (${errMsg}). Quarantined.`,
            remainingRequests,
            remainingTokens,
            timestamp: new Date().toISOString(),
          });
          keyUpdates.push({
            keyId: key.id,
            outcome: "invalid_key",
            tokens: 0,
            error: errMsg,
            cooldownUntil: null,
            remainingRequests,
            limitRequests,
            remainingTokens,
            limitTokens,
          });
          continue;
        }

        if (
          res.status === 404 ||
          (res.status === 400 && /decommission|does not exist|not found|model/i.test(errMsg))
        ) {
          deadModels.add(model.id);
          attempts.push({
            attempt: attemptCounter,
            keyId: key.id,
            keyMasked: key.masked,
            modelId: model.id,
            status: "model_unavailable",
            httpStatus: res.status,
            latencyMs,
            retryAfterSec: null,
            message: `Model unavailable (${errMsg}). Stepping to next model.`,
            remainingRequests,
            remainingTokens,
            timestamp: new Date().toISOString(),
          });
          modelUpdates.push({
            modelId: model.id,
            outcome: "model_unavailable",
            tokens: 0,
            latencyMs,
            error: errMsg,
            cooldownUntil: null,
          });
          break; // break inner key loop; move to next model immediately
        }

        attempts.push({
          attempt: attemptCounter,
          keyId: key.id,
          keyMasked: key.masked,
          modelId: model.id,
          status: "error",
          httpStatus: res.status,
          latencyMs,
          retryAfterSec: null,
          message: errMsg,
          remainingRequests,
          remainingTokens,
          timestamp: new Date().toISOString(),
        });
        keyUpdates.push({
          keyId: key.id,
          outcome: "error",
          tokens: 0,
          error: errMsg,
          cooldownUntil: null,
          remainingRequests,
          limitRequests,
          remainingTokens,
          limitTokens,
        });
        modelUpdates.push({
          modelId: model.id,
          outcome: "error",
          tokens: 0,
          latencyMs,
          error: errMsg,
          cooldownUntil: null,
        });
      } catch (err) {
        const latencyMs = Date.now() - callStart;
        const msg = err instanceof Error ? err.message : "Network error";
        lastError = msg;
        attempts.push({
          attempt: attemptCounter,
          keyId: key.id,
          keyMasked: key.masked,
          modelId: model.id,
          status: "error",
          httpStatus: null,
          latencyMs,
          retryAfterSec: null,
          message: msg,
          remainingRequests: null,
          remainingTokens: null,
          timestamp: new Date().toISOString(),
        });
        keyUpdates.push({
          keyId: key.id,
          outcome: "error",
          tokens: 0,
          error: msg,
          cooldownUntil: null,
          remainingRequests: null,
          limitRequests: null,
          remainingTokens: null,
          limitTokens: null,
        });
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }

  await flushUpdates();

  if (snapshot.enableTemplateFallback && options.fallbackText) {
    return {
      ok: true,
      text: options.fallbackText,
      modelUsed: "template-fallback",
      keyId: "none",
      keyMasked: "fallback",
      tokensPrompt: 0,
      tokensCompletion: 0,
      tokensTotal: 0,
      latencyMs: Date.now() - startAll,
      fallbackUsed: true,
      attempts,
      error: lastError,
    };
  }

  return {
    ok: false,
    text: "",
    modelUsed: "",
    keyId: "",
    keyMasked: "",
    tokensPrompt: 0,
    tokensCompletion: 0,
    tokensTotal: 0,
    latencyMs: Date.now() - startAll,
    fallbackUsed: false,
    attempts,
    error: lastError,
  };
}

function classifyModelTier(id: string): GroqModelConfig["tier"] {
  if (/120b|70b|maverick/i.test(id)) return "flagship";
  if (/qwen|deepseek|r1/i.test(id)) return "reasoning";
  if (/8b|7b|instant|nano|mini/i.test(id)) return "fast";
  return "balanced";
}

function prettyModelName(id: string): string {
  const known = DEFAULT_GROQ_MODELS.find((m) => m.id === id);
  if (known) return known.displayName;
  const part = id.split("/").pop() ?? id;
  return part
    .split("-")
    .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export async function syncGroqModelsLive(): Promise<{
  ok: boolean;
  discovered: string[];
  markedUnavailable: string[];
  error?: string;
}> {
  const keys = await updateState((state) => resolveAllGroqKeys(state).filter((k) => k.enabled));
  if (keys.length === 0) {
    return { ok: false, discovered: [], markedUnavailable: [], error: "No Groq API keys configured." };
  }

  let discoveredIds: string[] = [];
  let contextMap = new Map<string, number | null>();
  let lastErr = "Failed to fetch Groq models.";

  for (const key of keys) {
    try {
      const res = await fetch(GROQ_MODELS_URL, {
        headers: { Authorization: `Bearer ${key.apiKey}` },
        cache: "no-store",
      });
      if (!res.ok) {
        const body = await res.text();
        lastErr = extractErrorMessage(body, res.status);
        continue;
      }
      const json = (await res.json()) as {
        data?: Array<{ id: string; active?: boolean; context_window?: number }>;
      };
      const filtered = (json.data ?? []).filter(
        (m) => m.active !== false && !EXCLUDED_MODEL_PATTERNS.some((rx) => rx.test(m.id)),
      );
      discoveredIds = filtered.map((m) => m.id);
      contextMap = new Map(filtered.map((m) => [m.id, m.context_window ?? null]));
      lastErr = "";
      break;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : "Network error";
    }
  }

  if (lastErr) {
    return { ok: false, discovered: [], markedUnavailable: [], error: lastErr };
  }

  const discoveredSet = new Set(discoveredIds);
  const markedUnavailable: string[] = [];

  await updateState((state) => {
    for (const model of state.models) {
      if (discoveredSet.has(model.id)) {
        model.available = true;
        model.contextWindow = contextMap.get(model.id) ?? model.contextWindow;
      } else {
        model.available = false;
        markedUnavailable.push(model.id);
      }
    }

    let nextPriority = state.models.reduce((max, m) => Math.max(max, m.priority), 0) + 1;
    for (const id of discoveredIds) {
      if (!state.models.some((m) => m.id === id)) {
        state.models.push({
          id,
          displayName: prettyModelName(id),
          tier: classifyModelTier(id),
          enabled: true,
          priority: nextPriority++,
          contextWindow: contextMap.get(id) ?? null,
          available: true,
          requests: 0,
          successes: 0,
          errors: 0,
          rateLimitHits: 0,
          tokensUsed: 0,
          avgLatencyMs: 0,
          lastUsedAt: null,
          lastError: null,
          cooldownUntil: null,
        });
      }
    }

    state.settings.lastModelSyncAt = new Date().toISOString();
    appendActivity(state, {
      type: "model-sync",
      status: "info",
      repoFullName: null,
      mode: null,
      summary: `Synced ${discoveredIds.length} active Groq chat models (${markedUnavailable.length} unavailable).`,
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

  return { ok: true, discovered: discoveredIds, markedUnavailable };
}
