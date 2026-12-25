"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  Plus,
  ShieldCheck,
  Trash2,
  Unplug,
} from "lucide-react";
import type { ActivityLogEntry, PublicDashboardSnapshot } from "@/lib/types";
import { formatRelativeTime, Panel, StatusBadge } from "./ui-primitives";
import { AttemptTraceTable } from "./router-view";

export function ActivityView({ activities }: { activities: ActivityLogEntry[] }) {
  const [filter, setFilter] = useState<string>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered =
    filter === "all" ? activities : activities.filter((a) => a.type === filter || a.status === filter);

  return (
    <Panel
      title={`Activity Log (${filtered.length})`}
      subtitle="Every AI generation, chat command, dry-run preview, rotation trace, and commit."
      action={
        <div className="flex flex-wrap gap-1.5">
          {["all", "commit", "dry-run", "router-test", "error"].map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium capitalize transition ${
                filter === tab
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-white/[0.08] bg-[#18181d] text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      }
    >
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/[0.1] bg-[#0a0a0c] py-12 text-center text-xs text-zinc-500">
          No activity entries match this filter.
        </div>
      ) : (
        <div className="divide-y divide-white/[0.06]">
          {filtered.map((a) => {
            const expanded = expandedId === a.id;
            const tone =
              a.status === "success"
                ? "green"
                : a.status === "warning"
                  ? "amber"
                  : a.status === "error"
                    ? "red"
                    : "blue";
            return (
              <div key={a.id} className="py-3">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : a.id)}
                  className="flex w-full items-start justify-between gap-3 text-left"
                >
                  <div className="flex items-start gap-2.5">
                    {expanded ? (
                      <ChevronDown className="mt-0.5 h-4 w-4 text-zinc-500" />
                    ) : (
                      <ChevronRight className="mt-0.5 h-4 w-4 text-zinc-500" />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={tone} dot>
                          {a.type}
                        </StatusBadge>
                        {a.modelUsed && <StatusBadge tone="slate">{a.modelUsed}</StatusBadge>}
                        {a.fallbackUsed && <StatusBadge tone="amber">Failover used</StatusBadge>}
                      </div>
                      <p className="mt-1 text-xs text-zinc-200">{a.summary}</p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[11px] text-zinc-500 tabular-nums">
                    <div>{formatRelativeTime(a.timestamp)}</div>
                    {a.latencyMs > 0 && <div>{a.latencyMs}ms · {a.tokensTotal} tok</div>}
                  </div>
                </button>
                {expanded && (
                  <div className="mt-3 ml-6 space-y-3 rounded-lg border border-white/[0.08] bg-[#0a0a0c] p-4">
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
                      {a.keyMasked && (
                        <span>
                          Key: <code className="text-zinc-200">{a.keyMasked}</code>
                        </span>
                      )}
                      {a.commitMessage && (
                        <span>
                          Message: <code className="text-zinc-200">{a.commitMessage}</code>
                        </span>
                      )}
                      {a.commitUrl && (
                        <a
                          href={a.commitUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                        >
                          {a.commitSha?.slice(0, 7) ?? "commit"} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {a.afterSnippet && (
                      <pre className="max-h-56 overflow-auto rounded-md border border-white/[0.06] bg-[#121216] p-3 font-mono text-[11px] whitespace-pre-wrap text-zinc-300">
                        {a.afterSnippet}
                      </pre>
                    )}
                    <AttemptTraceTable attempts={a.attempts} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

export function SettingsView({
  snapshot,
  onRefresh,
  notify,
}: {
  snapshot: PublicDashboardSnapshot;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: "green" | "red" | "blue") => void;
}) {
  const s = snapshot.settings;
  const [githubToken, setGithubToken] = useState("");
  const [authorName, setAuthorName] = useState(s.authorName);
  const [authorEmail, setAuthorEmail] = useState(s.authorEmail);
  const [minCommitsPerDay, setMinCommitsPerDay] = useState(s.minCommitsPerDay ?? 1);
  const [maxCommitsPerDay, setMaxCommitsPerDay] = useState(s.maxCommitsPerDay ?? 3);
  const [maxRouterAttempts, setMaxRouterAttempts] = useState(s.maxRouterAttempts);
  const [skipCi, setSkipCi] = useState(s.skipCi);
  const [enableTemplateFallback, setEnableTemplateFallback] = useState(s.enableTemplateFallback);
  const [newGroqKey, setNewGroqKey] = useState("");
  const [newGroqLabel, setNewGroqLabel] = useState("");
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function saveGithubToken(e: React.FormEvent) {
    e.preventDefault();
    if (!githubToken.trim()) return;
    setBusy("token");
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ githubToken: githubToken.trim() }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        github?: { login?: string };
        syncedRepos?: { total?: number; added?: number };
      };
      if (!json.ok) {
        notify(json.error ?? "Token verification failed", "red");
        return;
      }
      setGithubToken("");
      const count = json.syncedRepos?.total ?? 0;
      notify(
        `Connected @${json.github?.login ?? "account"} & auto-imported ${count} standalone repo(s)!`,
        "green",
      );
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function disconnectGithub() {
    setBusy("disconnect");
    try {
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disconnectGithub: true }),
      });
      notify("Disconnected GitHub token.", "blue");
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function verifyDraftKey() {
    if (!newGroqKey.trim()) return;
    setBusy("verify-draft");
    setVerifyFeedback(null);
    try {
      const res = await fetch("/api/router/keys/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: newGroqKey.trim() }),
      });
      const json = (await res.json()) as {
        valid?: boolean;
        modelCount?: number;
        latencyMs?: number;
        error?: string;
      };
      if (json.valid) {
        setVerifyFeedback(`Valid key · ${json.modelCount ?? 0} models available · ${json.latencyMs ?? 0}ms`);
        notify("Groq key verified live.", "green");
      } else {
        setVerifyFeedback(json.error ?? "Key rejected by Groq.");
        notify(json.error ?? "Key invalid.", "red");
      }
    } finally {
      setBusy(null);
    }
  }

  async function addGroqKey(e: React.FormEvent) {
    e.preventDefault();
    if (!newGroqKey.trim()) return;
    setBusy("add-groq");
    try {
      const res = await fetch("/api/router/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: newGroqKey.trim(),
          label: newGroqLabel.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Could not add key", "red");
        return;
      }
      setNewGroqKey("");
      setNewGroqLabel("");
      setVerifyFeedback(null);
      notify("Groq key encrypted and added to pool.", "green");
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function verifyStoredKey(id: string, masked: string) {
    setBusy(`v-${id}`);
    try {
      const res = await fetch("/api/router/keys/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyId: id }),
      });
      const json = (await res.json()) as { valid?: boolean; modelCount?: number; error?: string };
      if (json.valid) {
        notify(`${masked} verified (${json.modelCount ?? 0} models).`, "green");
      } else {
        notify(`${masked} failed: ${json.error ?? "invalid"}`, "red");
      }
    } finally {
      setBusy(null);
    }
  }

  async function deleteStoredKey(id: string, masked: string) {
    setBusy(`d-${id}`);
    try {
      const res = await fetch(`/api/router/keys?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Cannot remove key", "red");
        return;
      }
      notify(`Removed ${masked}.`, "blue");
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function savePrefs(e: React.FormEvent) {
    e.preventDefault();
    setBusy("prefs");
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorName,
          authorEmail,
          minCommitsPerDay: Number(minCommitsPerDay),
          maxCommitsPerDay: Number(maxCommitsPerDay),
          maxRouterAttempts: Number(maxRouterAttempts),
          skipCi,
          enableTemplateFallback,
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Failed to save settings", "red");
        return;
      }
      notify("Settings saved.", "green");
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  const envVarsChecklist = [
    "GROQ_API_KEYS=key1,key2,key3",
    "CRON_SECRET=<32-byte-random-hex>",
    "ENCRYPTION_SECRET=<32-byte-random-hex>",
    "DASHBOARD_PASSWORD=<optional-login-password>",
    "UPSTASH_REDIS_REST_URL=<for-persistent-cloud-state>",
    "UPSTASH_REDIS_REST_TOKEN=<for-persistent-cloud-state>",
  ].join("\n");

  function copyEnvChecklist() {
    void navigator.clipboard?.writeText(envVarsChecklist);
    notify("Copied Vercel env template.", "blue");
  }

  return (
    <div className="space-y-6">
      <Panel
        title="Manage Groq API Keys (BYOK)"
        subtitle="Add and verify multiple Groq keys securely. Raw keys are encrypted server-side and never sent back to the browser."
      >
        <form onSubmit={addGroqKey} className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Label (e.g. Personal Key 1)"
              value={newGroqLabel}
              onChange={(e) => setNewGroqLabel(e.target.value)}
              className="h-9 w-48 rounded-lg border border-white/10 bg-[#0a0a0c] px-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
            <input
              type="password"
              placeholder="gsk_... (never exposed in browser)"
              value={newGroqKey}
              onChange={(e) => {
                setNewGroqKey(e.target.value);
                setVerifyFeedback(null);
              }}
              className="h-9 min-w-[240px] flex-1 rounded-lg border border-white/10 bg-[#0a0a0c] px-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={verifyDraftKey}
              disabled={busy === "verify-draft" || !newGroqKey.trim()}
              className="h-9 rounded-lg border border-white/15 bg-[#18181d] px-3 text-xs font-medium text-zinc-200 hover:bg-[#222229] disabled:opacity-40"
            >
              {busy === "verify-draft" ? "Checking..." : "Verify"}
            </button>
            <button
              type="submit"
              disabled={busy === "add-groq" || !newGroqKey.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
              Add Key
            </button>
          </div>
          {verifyFeedback && (
            <p className="text-xs text-zinc-300">{verifyFeedback}</p>
          )}
        </form>

        <div className="mt-4 divide-y divide-white/[0.06] border-t border-white/[0.08]">
          {snapshot.keys.length === 0 && (
            <p className="py-4 text-xs text-zinc-500">
              No keys added yet. Add one above or set GROQ_API_KEYS in environment variables.
            </p>
          )}
          {snapshot.keys.map((k) => (
            <div key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="flex items-center gap-2.5">
                <KeyRound className="h-3.5 w-3.5 text-zinc-500 stroke-[1.5]" />
                <span className="text-xs font-medium text-zinc-200">{k.label}</span>
                <code className="font-mono text-[11px] text-zinc-500">{k.masked}</code>
                <StatusBadge tone={k.source === "env" ? "blue" : "slate"}>
                  {k.source.toUpperCase()}
                </StatusBadge>
                <StatusBadge
                  tone={k.status === "healthy" ? "green" : k.status === "cooldown" ? "amber" : "red"}
                  dot
                >
                  {k.status}
                </StatusBadge>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void verifyStoredKey(k.id, k.masked)}
                  disabled={busy === `v-${k.id}`}
                  className="rounded border border-white/10 bg-[#18181d] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-[#222229]"
                >
                  {busy === `v-${k.id}` ? "Checking..." : "Verify"}
                </button>
                {k.source === "ui" && (
                  <button
                    type="button"
                    onClick={() => void deleteStoredKey(k.id, k.masked)}
                    className="rounded border border-rose-500/25 p-1 text-rose-400 hover:bg-rose-500/10"
                    title="Delete key"
                  >
                    <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel
        title="GitHub Connection & Commit Identity"
        subtitle="Use a Fine-Grained PAT scoped only to selected repositories (Contents: Read & Write)."
      >
        {s.githubUsername ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] p-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <div>
                <div className="text-sm font-medium text-zinc-100">
                  Connected as @{s.githubUsername}
                </div>
                <div className="font-mono text-xs text-zinc-400">
                  Token: {s.githubTokenMasked}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={disconnectGithub}
              disabled={busy === "disconnect"}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
            >
              <Unplug className="h-3.5 w-3.5 stroke-[1.5]" />
              Disconnect
            </button>
          </div>
        ) : (
          <form onSubmit={saveGithubToken} className="flex flex-wrap gap-2">
            <input
              type="password"
              value={githubToken}
              onChange={(e) => setGithubToken(e.target.value)}
              placeholder="github_pat_... (stored AES-256-GCM encrypted)"
              className="h-9 min-w-[260px] flex-1 rounded-lg border border-white/10 bg-[#0a0a0c] px-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy === "token"}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
            >
              <ShieldCheck className="h-3.5 w-3.5 stroke-[1.5]" />
              {busy === "token" ? "Verifying..." : "Verify & Save Token"}
            </button>
          </form>
        )}

        <form onSubmit={savePrefs} className="mt-5 grid grid-cols-1 gap-4 border-t border-white/[0.08] pt-5 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="text-zinc-400">Commit Author Name</span>
            <input
              type="text"
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              placeholder="Your Name"
              className="h-9 w-full rounded-lg border border-white/10 bg-[#0a0a0c] px-3 text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-zinc-400">Verified Email (required for green boxes)</span>
            {s.githubEmailOptions.length > 0 ? (
              <select
                value={authorEmail}
                onChange={(e) => setAuthorEmail(e.target.value)}
                className="h-9 w-full rounded-lg border border-white/10 bg-[#0a0a0c] px-3 text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
              >
                {s.githubEmailOptions.map((opt) => (
                  <option key={opt.email} value={opt.email}>
                    {opt.email} {opt.primary ? "(primary)" : ""}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="email"
                value={authorEmail}
                onChange={(e) => setAuthorEmail(e.target.value)}
                placeholder="id+username@users.noreply.github.com"
                className="h-9 w-full rounded-lg border border-white/10 bg-[#0a0a0c] px-3 text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
              />
            )}
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-zinc-400">Random Daily Commits (Min – Max)</span>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={10}
                value={minCommitsPerDay}
                onChange={(e) => setMinCommitsPerDay(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-white/10 bg-[#0a0a0c] px-3 font-mono text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
              />
              <span className="text-zinc-500">to</span>
              <input
                type="number"
                min={1}
                max={10}
                value={maxCommitsPerDay}
                onChange={(e) => setMaxCommitsPerDay(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-white/10 bg-[#0a0a0c] px-3 font-mono text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
              />
            </div>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-zinc-400">Max Failover Attempts Per Run</span>
            <input
              type="number"
              min={1}
              max={30}
              value={maxRouterAttempts}
              onChange={(e) => setMaxRouterAttempts(Number(e.target.value))}
              className="h-9 w-full rounded-lg border border-white/10 bg-[#0a0a0c] px-3 font-mono text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
            />
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={skipCi}
              onChange={(e) => setSkipCi(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            Append <code className="rounded bg-[#18181d] px-1 py-0.5">[skip ci]</code> to skip unnecessary builds
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={enableTemplateFallback}
              onChange={(e) => setEnableTemplateFallback(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            Use deterministic template if all Groq keys/models cool down
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={busy === "prefs"}
              className="h-9 rounded-lg bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
            >
              {busy === "prefs" ? "Saving..." : "Save Preferences"}
            </button>
          </div>
        </form>
      </Panel>

      <Panel
        title="Vercel Deployment Env Vars"
        subtitle="vercel.json runs /api/cron/run once daily at 09:00 UTC (Hobby free plan compatible)."
        action={
          <button
            type="button"
            onClick={copyEnvChecklist}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/10 bg-[#18181d] px-3 text-xs text-zinc-200 hover:bg-[#222229]"
          >
            <Copy className="h-3.5 w-3.5 stroke-[1.5]" /> Copy Template
          </button>
        }
      >
        <div className="mb-3 flex flex-wrap gap-2">
          <StatusBadge tone={snapshot.storageBackend === "upstash-redis" ? "green" : "amber"}>
            Storage: {snapshot.storageBackend}
          </StatusBadge>
          <StatusBadge tone={snapshot.encryptionConfigured ? "green" : "amber"}>
            ENCRYPTION_SECRET: {snapshot.encryptionConfigured ? "Set" : "Dev default"}
          </StatusBadge>
          <StatusBadge tone={snapshot.cronSecretConfigured ? "green" : "amber"}>
            CRON_SECRET: {snapshot.cronSecretConfigured ? "Set" : "Missing"}
          </StatusBadge>
          <StatusBadge tone={snapshot.authRequired ? "green" : "slate"}>
            Dashboard Lock: {snapshot.authRequired ? "Password On" : "Open"}
          </StatusBadge>
        </div>
        <pre className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#0a0a0c] p-4 font-mono text-xs text-zinc-300">
          {envVarsChecklist}
        </pre>
      </Panel>
    </div>
  );
}
