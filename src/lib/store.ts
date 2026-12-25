import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ActivityLogEntry,
  DailyCommitPlan,
  GroqKeyStats,
  GroqModelConfig,
  ManagedRepo,
  PersistedState,
  PublicDashboardSnapshot,
  RuntimeKeyState,
  StorageBackend,
} from "./types";
import {
  decryptSecret,
  isCronSecretConfigured,
  isDashboardAuthRequired,
  isEncryptionSecretConfigured,
  keyFingerprint,
  maskSecret,
} from "./security";

const STORE_KEY = "greenpulse:state:v1";
const LOCAL_DATA_DIR = path.join(process.cwd(), ".data");
const LOCAL_DATA_FILE = path.join(LOCAL_DATA_DIR, "greenpulse-state.json");
const MAX_ACTIVITIES = 150;

let memoryFallbackState: PersistedState | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();

export const DEFAULT_GROQ_MODELS: GroqModelConfig[] = [
  {
    id: "openai/gpt-oss-120b",
    displayName: "GPT-OSS 120B",
    tier: "flagship",
    enabled: true,
    priority: 1,
    contextWindow: 131072,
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
  },
  {
    id: "qwen/qwen3.8-27b",
    displayName: "Qwen 3.8 27B",
    tier: "reasoning",
    enabled: true,
    priority: 2,
    contextWindow: 131072,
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
  },
  {
    id: "openai/gpt-oss-20b",
    displayName: "GPT-OSS 20B",
    tier: "balanced",
    enabled: true,
    priority: 3,
    contextWindow: 131072,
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
  },
  {
    id: "allam-2-7b",
    displayName: "Allam 2 7B",
    tier: "fast",
    enabled: true,
    priority: 4,
    contextWindow: 4096,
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
  },
];

export function createDefaultState(): PersistedState {
  return {
    version: 1,
    settings: {
      automationEnabled: true,
      rotationStrategy: "round-robin-least-recent",
      minCommitsPerDay: 1,
      maxCommitsPerDay: 3,
      skipCi: true,
      authorName: "",
      authorEmail: "",
      timezone: "Asia/Kolkata",
      workingHourStart: 9,
      workingHourEnd: 22,
      maxRouterAttempts: 18,
      routerTimeBudgetMs: 25000,
      enableTemplateFallback: true,
      encryptedGithubToken: null,
      githubTokenMasked: null,
      githubUsername: null,
      githubEmailOptions: [],
      lastCronRunAt: null,
      lastModelSyncAt: null,
      nextKeyCursor: 0,
      nextRepoCursor: 0,
      dailyPlan: null,
    },
    customGroqKeys: [],
    keyStates: {},
    pairCooldowns: {},
    models: DEFAULT_GROQ_MODELS.map((m) => ({ ...m })),
    repos: [],
    activities: [],
  };
}

function getUpstashConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

export function detectStorageBackend(): { backend: StorageBackend; warning: string | null } {
  if (getUpstashConfig()) {
    return { backend: "upstash-redis", warning: null };
  }
  if (process.env.VERCEL === "1") {
    return {
      backend: "memory-ephemeral",
      warning:
        "Running on Vercel without Upstash Redis credentials. Logs and UI changes reset on cold starts. Add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN for permanent cloud state.",
    };
  }
  return { backend: "local-file", warning: null };
}

function ensureDefaultKeyState(): RuntimeKeyState {
  return {
    status: "healthy",
    requests: 0,
    successes: 0,
    errors: 0,
    rateLimitHits: 0,
    tokensUsed: 0,
    lastUsedAt: null,
    lastError: null,
    cooldownUntil: null,
    remainingRequests: null,
    limitRequests: null,
    remainingTokens: null,
    limitTokens: null,
    enabled: true,
  };
}

function normalizeState(raw: Partial<PersistedState> | null): PersistedState {
  const defaults = createDefaultState();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    version: 1,
    settings: { ...defaults.settings, ...(raw.settings ?? {}) },
    customGroqKeys: Array.isArray(raw.customGroqKeys) ? raw.customGroqKeys : [],
    keyStates: raw.keyStates && typeof raw.keyStates === "object" ? raw.keyStates : {},
    pairCooldowns: raw.pairCooldowns && typeof raw.pairCooldowns === "object" ? raw.pairCooldowns : {},
    models: Array.isArray(raw.models) && raw.models.length > 0 ? raw.models : defaults.models,
    repos: Array.isArray(raw.repos) ? raw.repos : [],
    activities: Array.isArray(raw.activities) ? raw.activities.slice(0, MAX_ACTIVITIES) : [],
  };
}

async function readFromUpstash(cfg: { url: string; token: string }): Promise<PersistedState | null> {
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["GET", STORE_KEY]),
    cache: "no-store",
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { result?: string | null };
  if (!json.result) return null;
  let parsed: unknown = JSON.parse(json.result);
  // Defensively unwrap if an older double-encoded value exists
  if (typeof parsed === "string") {
    parsed = JSON.parse(parsed);
  }
  return normalizeState(parsed as Partial<PersistedState>);
}

async function writeToUpstash(cfg: { url: string; token: string }, state: PersistedState): Promise<void> {
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["SET", STORE_KEY, JSON.stringify(state)]),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Upstash write failed with HTTP ${res.status}`);
  }
}

export async function loadState(): Promise<PersistedState> {
  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      const remote = await readFromUpstash(upstash);
      return remote ?? createDefaultState();
    } catch {
      return memoryFallbackState ?? createDefaultState();
    }
  }
  if (process.env.VERCEL === "1") {
    return memoryFallbackState ?? createDefaultState();
  }
  try {
    const content = await fs.readFile(LOCAL_DATA_FILE, "utf8");
    const parsed = normalizeState(JSON.parse(content) as Partial<PersistedState>);
    memoryFallbackState = parsed;
    return parsed;
  } catch {
    return memoryFallbackState ?? createDefaultState();
  }
}

export async function saveState(state: PersistedState): Promise<void> {
  const trimmed: PersistedState = {
    ...state,
    activities: state.activities.slice(0, MAX_ACTIVITIES),
  };
  memoryFallbackState = trimmed;
  const upstash = getUpstashConfig();
  if (upstash) {
    await writeToUpstash(upstash, trimmed);
    return;
  }
  if (process.env.VERCEL === "1") {
    return;
  }
  await fs.mkdir(LOCAL_DATA_DIR, { recursive: true });
  const tempPath = `${LOCAL_DATA_FILE}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(trimmed, null, 2), "utf8");
  await fs.rename(tempPath, LOCAL_DATA_FILE);
}

export async function updateState<T>(mutator: (state: PersistedState) => T | Promise<T>): Promise<T> {
  let result!: T;
  const run = async (): Promise<void> => {
    const current = await loadState();
    result = await mutator(current);
    await saveState(current);
  };
  const next = writeQueue.then(run, run);
  writeQueue = next.catch(() => undefined);
  await next;
  return result;
}

export interface ResolvedGroqKey {
  id: string;
  label: string;
  apiKey: string;
  masked: string;
  source: "env" | "ui";
  enabled: boolean;
}

export function resolveAllGroqKeys(state: PersistedState): ResolvedGroqKey[] {
  const seen = new Set<string>();
  const resolved: ResolvedGroqKey[] = [];

  const envRaw = process.env.GROQ_API_KEYS ?? process.env.GROQ_API_KEY ?? "";
  const envList = envRaw
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  envList.forEach((apiKey, index) => {
    const id = `env_${keyFingerprint(apiKey)}`;
    if (seen.has(id)) return;
    seen.add(id);
    const runtime = state.keyStates[id];
    resolved.push({
      id,
      label: `Groq Env Key ${index + 1}`,
      apiKey,
      masked: maskSecret(apiKey),
      source: "env",
      enabled: runtime?.enabled ?? true,
    });
  });

  for (const custom of state.customGroqKeys) {
    const decrypted = decryptSecret(custom.encryptedKey);
    if (!decrypted) continue;
    if (seen.has(custom.id)) continue;
    seen.add(custom.id);
    const runtime = state.keyStates[custom.id];
    resolved.push({
      id: custom.id,
      label: custom.label,
      apiKey: decrypted,
      masked: custom.masked,
      source: "ui",
      enabled: runtime?.enabled ?? custom.enabled,
    });
  }

  return resolved;
}

export function getPublicGroqKeys(state: PersistedState): GroqKeyStats[] {
  const now = Date.now();
  return resolveAllGroqKeys(state).map((k) => {
    const rt = state.keyStates[k.id] ?? ensureDefaultKeyState();
    const cooldownActive = rt.cooldownUntil ? new Date(rt.cooldownUntil).getTime() > now : false;
    let status = rt.status;
    if (!k.enabled) {
      status = "disabled";
    } else if (status === "invalid") {
      status = "invalid";
    } else if (cooldownActive) {
      status = "cooldown";
    } else {
      status = "healthy";
    }
    return {
      id: k.id,
      label: k.label,
      masked: k.masked,
      source: k.source,
      enabled: k.enabled,
      status,
      requests: rt.requests,
      successes: rt.successes,
      errors: rt.errors,
      rateLimitHits: rt.rateLimitHits,
      tokensUsed: rt.tokensUsed,
      lastUsedAt: rt.lastUsedAt,
      lastError: rt.lastError,
      cooldownUntil: cooldownActive ? rt.cooldownUntil : null,
      remainingRequests: rt.remainingRequests,
      limitRequests: rt.limitRequests,
      remainingTokens: rt.remainingTokens,
      limitTokens: rt.limitTokens,
    };
  });
}

export function resolveGithubToken(state: PersistedState): string | null {
  if (state.settings.encryptedGithubToken) {
    const decrypted = decryptSecret(state.settings.encryptedGithubToken);
    if (decrypted) return decrypted;
  }
  const envToken = process.env.GITHUB_TOKEN?.trim();
  return envToken && envToken.length > 0 ? envToken : null;
}

export function appendActivity(
  state: PersistedState,
  entry: Omit<ActivityLogEntry, "id" | "timestamp"> & { timestamp?: string },
): ActivityLogEntry {
  const full: ActivityLogEntry = {
    ...entry,
    id: crypto.randomUUID(),
    timestamp: entry.timestamp ?? new Date().toISOString(),
  };
  state.activities.unshift(full);
  if (state.activities.length > MAX_ACTIVITIES) {
    state.activities = state.activities.slice(0, MAX_ACTIVITIES);
  }
  return full;
}

export function getOrInitKeyState(state: PersistedState, keyId: string): RuntimeKeyState {
  if (!state.keyStates[keyId]) {
    state.keyStates[keyId] = ensureDefaultKeyState();
  }
  return state.keyStates[keyId];
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function buildHeatmap(activities: ActivityLogEntry[], days = 182): Array<{ date: string; count: number }> {
  const counts = new Map<string, number>();
  for (const act of activities) {
    if (act.type === "commit" && act.status === "success") {
      const day = act.timestamp.slice(0, 10);
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
  }
  const out: Array<{ date: string; count: number }> = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    const iso = toIsoDate(d);
    out.push({ date: iso, count: counts.get(iso) ?? 0 });
  }
  return out;
}

export function buildDailySeries(
  activities: ActivityLogEntry[],
  days = 14,
): Array<{ date: string; commits: number; dryRuns: number; tokens: number; avgLatencyMs: number }> {
  const buckets = new Map<
    string,
    { commits: number; dryRuns: number; tokens: number; latencySum: number; latencyCount: number }
  >();
  for (const act of activities) {
    const day = act.timestamp.slice(0, 10);
    const existing = buckets.get(day) ?? {
      commits: 0,
      dryRuns: 0,
      tokens: 0,
      latencySum: 0,
      latencyCount: 0,
    };
    if (act.type === "commit" && act.status === "success") existing.commits += 1;
    if (act.type === "dry-run") existing.dryRuns += 1;
    existing.tokens += act.tokensTotal;
    if (act.latencyMs > 0) {
      existing.latencySum += act.latencyMs;
      existing.latencyCount += 1;
    }
    buckets.set(day, existing);
  }
  const out: Array<{ date: string; commits: number; dryRuns: number; tokens: number; avgLatencyMs: number }> = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() - i);
    const iso = toIsoDate(d);
    const b = buckets.get(iso);
    out.push({
      date: iso.slice(5),
      commits: b?.commits ?? 0,
      dryRuns: b?.dryRuns ?? 0,
      tokens: b?.tokens ?? 0,
      avgLatencyMs: b && b.latencyCount > 0 ? Math.round(b.latencySum / b.latencyCount) : 0,
    });
  }
  return out;
}

export async function getPublicDashboardSnapshot(): Promise<PublicDashboardSnapshot> {
  const state = await loadState();
  const storage = detectStorageBackend();
  const keys = getPublicGroqKeys(state);
  const now = Date.now();
  const todayIso = toIsoDate(new Date());
  const plan = ensureDailyCommitPlan(state, todayIso);
  const models = [...state.models]
    .sort((a, b) => a.priority - b.priority)
    .map((m) => ({
      ...m,
      cooldownUntil: m.cooldownUntil && new Date(m.cooldownUntil).getTime() > now ? m.cooldownUntil : null,
    }));

  const healthyModels = models.filter((m) => m.enabled && m.available && !m.cooldownUntil).length;
  const healthyKeys = keys.filter((k) => k.enabled && k.status === "healthy").length;

  const totalCommits = state.activities.filter((a) => a.type === "commit" && a.status === "success").length;
  const commitsToday = state.activities.filter(
    (a) => a.type === "commit" && a.status === "success" && a.timestamp.slice(0, 10) === todayIso,
  ).length;
  const totalDryRuns = state.activities.filter((a) => a.type === "dry-run").length;
  const totalTokens = state.activities.reduce((sum, a) => sum + (a.tokensTotal || 0), 0);
  const timed = state.activities.filter((a) => a.latencyMs > 0);
  const avgLatencyMs =
    timed.length > 0 ? Math.round(timed.reduce((sum, a) => sum + a.latencyMs, 0) / timed.length) : 0;
  const rateLimitRecoveries = state.activities.reduce(
    (sum, a) => sum + a.attempts.filter((t) => t.status === "rate_limited").length,
    0,
  );

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { encryptedGithubToken: _omit, ...publicSettings } = state.settings;
  publicSettings.dailyPlan = plan;

  return {
    storageBackend: storage.backend,
    storageWarning: storage.warning,
    authRequired: isDashboardAuthRequired(),
    encryptionConfigured: isEncryptionSecretConfigured(),
    cronSecretConfigured: isCronSecretConfigured(),
    settings: publicSettings,
    keys,
    models,
    repos: state.repos,
    activities: state.activities,
    metrics: {
      totalCommits,
      commitsToday,
      plannedToday: plan.targetCommits,
      totalDryRuns,
      healthyKeys,
      totalKeys: keys.length,
      healthyModels,
      totalModels: models.length,
      totalTokens,
      avgLatencyMs,
      rateLimitRecoveries,
    },
    heatmap: buildHeatmap(state.activities),
    dailySeries: buildDailySeries(state.activities),
  };
}

export function ensureDailyCommitPlan(state: PersistedState, todayIso?: string): DailyCommitPlan {
  const date = todayIso ?? toIsoDate(new Date());
  if (state.settings.dailyPlan && state.settings.dailyPlan.date === date) {
    return state.settings.dailyPlan;
  }
  const min = Math.max(1, Math.min(state.settings.minCommitsPerDay ?? 1, 10));
  const max = Math.max(min, Math.min(state.settings.maxCommitsPerDay ?? 3, 10));
  const targetCommits = min + Math.floor(Math.random() * (max - min + 1));

  const startHour = Math.max(0, Math.min(state.settings.workingHourStart ?? 9, 22));
  const endHour = Math.max(startHour + 1, Math.min(state.settings.workingHourEnd ?? 22, 23));
  const pool: number[] = [];
  for (let h = startHour; h <= endHour; h++) pool.push(h);
  // Shuffle hours using Fisher-Yates for natural human-like distribution
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const plannedHours = pool.slice(0, Math.min(targetCommits, pool.length)).sort((a, b) => a - b);

  const plan: DailyCommitPlan = {
    date,
    targetCommits,
    plannedHours,
    completedHours: [],
    commitsDone: 0,
  };
  state.settings.dailyPlan = plan;
  return plan;
}

export function pickRandomEligibleRepos(state: PersistedState, count: number): ManagedRepo[] {
  const enabled = state.repos.filter((r) => r.enabled && !r.isFork);
  if (enabled.length === 0) return [];
  // Shuffle copy so consecutive runs pick different repos naturally
  const shuffled = [...enabled];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  // Prefer repos that haven't been updated today if enough exist
  const todayIso = toIsoDate(new Date());
  const untouchedToday = shuffled.filter((r) => !r.lastUpdatedAt || r.lastUpdatedAt.slice(0, 10) !== todayIso);
  const ordered = untouchedToday.length >= count ? untouchedToday : [...untouchedToday, ...shuffled.filter((r) => r.lastUpdatedAt?.slice(0, 10) === todayIso)];
  return ordered.slice(0, Math.min(count, ordered.length));
}

export function selectNextRepo(state: PersistedState): ManagedRepo | null {
  return pickRandomEligibleRepos(state, 1)[0] ?? null;
}
