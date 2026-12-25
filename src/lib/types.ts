export type UpdateMode =
  | "health-digest"
  | "til-insight"
  | "changelog-brief"
  | "roadmap-note"
  | "profile-sync";

export type KeyHealthStatus = "healthy" | "cooldown" | "invalid" | "disabled";

export type StorageBackend = "upstash-redis" | "local-file" | "memory-ephemeral";

export interface GroqKeyStats {
  id: string;
  label: string;
  masked: string;
  source: "env" | "ui";
  enabled: boolean;
  status: KeyHealthStatus;
  requests: number;
  successes: number;
  errors: number;
  rateLimitHits: number;
  tokensUsed: number;
  lastUsedAt: string | null;
  lastError: string | null;
  cooldownUntil: string | null;
  remainingRequests: number | null;
  limitRequests: number | null;
  remainingTokens: number | null;
  limitTokens: number | null;
}

export interface StoredCustomGroqKey {
  id: string;
  label: string;
  encryptedKey: string;
  masked: string;
  enabled: boolean;
}

export interface GroqModelConfig {
  id: string;
  displayName: string;
  tier: "flagship" | "balanced" | "fast" | "reasoning";
  enabled: boolean;
  priority: number;
  contextWindow: number | null;
  available: boolean;
  requests: number;
  successes: number;
  errors: number;
  rateLimitHits: number;
  tokensUsed: number;
  avgLatencyMs: number;
  lastUsedAt: string | null;
  lastError: string | null;
  cooldownUntil: string | null;
}

export interface AttemptTrace {
  attempt: number;
  keyId: string;
  keyMasked: string;
  modelId: string;
  status: "success" | "rate_limited" | "invalid_key" | "model_unavailable" | "error" | "skipped_cooldown";
  httpStatus: number | null;
  latencyMs: number;
  retryAfterSec: number | null;
  message: string;
  remainingRequests: number | null;
  remainingTokens: number | null;
  timestamp: string;
}

export interface RouterResult {
  ok: boolean;
  text: string;
  modelUsed: string;
  keyId: string;
  keyMasked: string;
  tokensPrompt: number;
  tokensCompletion: number;
  tokensTotal: number;
  latencyMs: number;
  fallbackUsed: boolean;
  attempts: AttemptTrace[];
  error?: string;
}

export interface ManagedRepo {
  id: string;
  owner: string;
  repo: string;
  fullName: string;
  defaultBranch: string;
  readmePath: string;
  mode: UpdateMode;
  enabled: boolean;
  isPrivate: boolean;
  isFork: boolean;
  demoUrl: string;
  customFocus: string;
  description: string;
  language: string;
  lastUpdatedAt: string | null;
  lastCommitSha: string | null;
  lastCommitUrl: string | null;
  lastDemoStatus: number | null;
  lastDemoLatencyMs: number | null;
  totalCommits: number;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  type: "commit" | "dry-run" | "router-test" | "model-sync" | "rotation" | "error" | "settings";
  status: "success" | "warning" | "error" | "info";
  repoFullName: string | null;
  mode: UpdateMode | null;
  summary: string;
  commitSha: string | null;
  commitUrl: string | null;
  commitMessage: string | null;
  modelUsed: string | null;
  keyMasked: string | null;
  tokensTotal: number;
  latencyMs: number;
  fallbackUsed: boolean;
  beforeSnippet: string | null;
  afterSnippet: string | null;
  attempts: AttemptTrace[];
}

export interface DailyCommitPlan {
  date: string;
  targetCommits: number;
  plannedHours: number[];
  completedHours: number[];
  commitsDone: number;
}

export interface AppSettings {
  automationEnabled: boolean;
  rotationStrategy: "round-robin-least-recent" | "priority-first";
  minCommitsPerDay: number;
  maxCommitsPerDay: number;
  skipCi: boolean;
  authorName: string;
  authorEmail: string;
  timezone: string;
  workingHourStart: number;
  workingHourEnd: number;
  maxRouterAttempts: number;
  routerTimeBudgetMs: number;
  enableTemplateFallback: boolean;
  encryptedGithubToken: string | null;
  githubTokenMasked: string | null;
  githubUsername: string | null;
  githubEmailOptions: Array<{ email: string; primary: boolean; verified: boolean }>;
  lastCronRunAt: string | null;
  lastModelSyncAt: string | null;
  nextKeyCursor: number;
  nextRepoCursor: number;
  dailyPlan: DailyCommitPlan | null;
}

export interface RuntimeKeyState {
  status: KeyHealthStatus;
  requests: number;
  successes: number;
  errors: number;
  rateLimitHits: number;
  tokensUsed: number;
  lastUsedAt: string | null;
  lastError: string | null;
  cooldownUntil: string | null;
  remainingRequests: number | null;
  limitRequests: number | null;
  remainingTokens: number | null;
  limitTokens: number | null;
  enabled: boolean;
}

export interface PersistedState {
  version: number;
  settings: AppSettings;
  customGroqKeys: StoredCustomGroqKey[];
  keyStates: Record<string, RuntimeKeyState>;
  pairCooldowns: Record<string, string>;
  models: GroqModelConfig[];
  repos: ManagedRepo[];
  activities: ActivityLogEntry[];
}

export interface PublicDashboardSnapshot {
  storageBackend: StorageBackend;
  storageWarning: string | null;
  authRequired: boolean;
  encryptionConfigured: boolean;
  cronSecretConfigured: boolean;
  settings: Omit<AppSettings, "encryptedGithubToken">;
  keys: GroqKeyStats[];
  models: GroqModelConfig[];
  repos: ManagedRepo[];
  activities: ActivityLogEntry[];
  metrics: {
    totalCommits: number;
    commitsToday: number;
    plannedToday: number;
    totalDryRuns: number;
    healthyKeys: number;
    totalKeys: number;
    healthyModels: number;
    totalModels: number;
    totalTokens: number;
    avgLatencyMs: number;
    rateLimitRecoveries: number;
  };
  heatmap: Array<{ date: string; count: number }>;
  dailySeries: Array<{
    date: string;
    commits: number;
    dryRuns: number;
    tokens: number;
    avgLatencyMs: number;
  }>;
}

export interface DryRunResult {
  ok: boolean;
  repoFullName: string;
  branch: string;
  readmePath: string;
  mode: UpdateMode;
  commitMessage: string;
  beforeBlock: string | null;
  afterBlock: string;
  changed: boolean;
  demoCheck: { url: string; ok: boolean; status: number | null; latencyMs: number | null; error?: string } | null;
  routerResult: RouterResult;
  warning?: string;
}

export interface CommitRunResult extends DryRunResult {
  committed: boolean;
  commitSha: string | null;
  commitUrl: string | null;
  commitError?: string;
}

export interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatProposedAction {
  type: "commit" | "dry-run" | "random-commit";
  repoId: string;
  repoFullName: string;
  branch: string;
  mode: UpdateMode;
  customNote: string;
}

export interface ChatContextSnapshot {
  githubUsername?: string | null;
  automationEnabled?: boolean;
  commitsToday?: number;
  plannedToday?: number;
  repos?: Array<{
    id: string;
    fullName: string;
    defaultBranch: string;
    mode: UpdateMode;
    enabled: boolean;
    language: string;
    totalCommits: number;
    lastUpdatedAt: string | null;
  }>;
  recentActivities?: Array<{
    type: string;
    status: string;
    summary: string;
    timestamp: string;
    repoFullName: string | null;
  }>;
}

export interface ChatResponsePayload {
  ok: boolean;
  reply: string;
  zeroTokenLocal: boolean;
  modelUsed: string;
  keyMasked: string;
  tokensTotal: number;
  latencyMs: number;
  fallbackUsed: boolean;
  proposedAction: ChatProposedAction | null;
  attempts: AttemptTrace[];
  error?: string;
}
