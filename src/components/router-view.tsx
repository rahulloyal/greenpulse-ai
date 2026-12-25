"use client";

import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { AttemptTrace, GroqKeyStats, GroqModelConfig, RouterResult } from "@/lib/types";
import { formatRelativeTime, Panel, StatusBadge } from "./ui-primitives";

export function RouterView({
  keys,
  models,
  lastModelSyncAt,
  onRefresh,
  notify,
}: {
  keys: GroqKeyStats[];
  models: GroqModelConfig[];
  lastModelSyncAt: string | null;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: "green" | "red" | "blue") => void;
}) {
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [testPrompt, setTestPrompt] = useState(
    "Write one crisp 1-sentence engineering tip for keeping a GitHub repository README helpful.",
  );
  const [testResult, setTestResult] = useState<RouterResult | null>(null);

  async function addKey(e: React.FormEvent) {
    e.preventDefault();
    if (!newKey.trim()) return;
    setBusy("add-key");
    try {
      const res = await fetch("/api/router/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: newKey.trim(), label: newLabel.trim() || undefined }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Failed to add key", "red");
        return;
      }
      setNewKey("");
      setNewLabel("");
      notify("Encrypted Groq key added to rotation pool.", "green");
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function toggleKey(k: GroqKeyStats) {
    setBusy(k.id);
    try {
      await fetch("/api/router/keys", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: k.id, enabled: !k.enabled }),
      });
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function resetKey(k: GroqKeyStats) {
    setBusy(`reset-${k.id}`);
    try {
      await fetch("/api/router/keys", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: k.id, resetHealth: true }),
      });
      notify(`Reset cooldown/health for ${k.masked}`, "blue");
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function deleteKey(k: GroqKeyStats) {
    setBusy(`del-${k.id}`);
    try {
      const res = await fetch(`/api/router/keys?id=${encodeURIComponent(k.id)}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Could not delete key", "red");
        return;
      }
      notify(`Removed ${k.masked}`, "blue");
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function syncModels() {
    setBusy("sync-models");
    try {
      const res = await fetch("/api/router/models", { method: "POST" });
      const json = (await res.json()) as {
        ok: boolean;
        discovered?: string[];
        markedUnavailable?: string[];
        error?: string;
      };
      if (!json.ok) {
        notify(json.error ?? "Model sync failed", "red");
        return;
      }
      notify(
        `Synced ${json.discovered?.length ?? 0} live Groq chat models.`,
        "green",
      );
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function updateModel(
    id: string,
    body: { enabled?: boolean; direction?: "up" | "down"; resetCooldown?: boolean },
  ) {
    setBusy(`m-${id}`);
    try {
      await fetch("/api/router/models", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...body }),
      });
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function runTest() {
    setBusy("test");
    try {
      const res = await fetch("/api/router/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: testPrompt }),
      });
      const json = (await res.json()) as { ok: boolean; result?: RouterResult; error?: string };
      if (json.result) setTestResult(json.result);
      if (json.ok) {
        notify(
          `Failover test succeeded via ${json.result?.modelUsed} (${json.result?.keyMasked}).`,
          "green",
        );
      } else {
        notify(json.result?.error ?? json.error ?? "Router test failed", "red");
      }
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <Panel
        title="Live Failover Tester"
        subtitle="Runs a real request through the bounded key + model rotation loop and prints every attempt."
        action={
          <button
            type="button"
            onClick={runTest}
            disabled={busy === "test"}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#05120a] transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {busy === "test" ? "Testing..." : "Run Router Test"}
          </button>
        }
      >
        <textarea
          value={testPrompt}
          onChange={(e) => setTestPrompt(e.target.value)}
          rows={2}
          className="w-full rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-sm text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
        />
        {testResult && (
          <div className="mt-4 space-y-3 rounded-lg border border-white/[0.08] bg-[#0a0a0c] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={testResult.ok ? "green" : "red"} dot>
                {testResult.ok ? "Success" : "Failed"}
              </StatusBadge>
              {testResult.modelUsed && (
                <StatusBadge tone="blue">{testResult.modelUsed}</StatusBadge>
              )}
              {testResult.keyMasked && (
                <StatusBadge tone="slate">{testResult.keyMasked}</StatusBadge>
              )}
              <span className="text-xs text-[#8b9bb0]">
                {testResult.latencyMs}ms · {testResult.tokensTotal} tokens ·{" "}
                {testResult.attempts.length} attempt(s)
              </span>
            </div>
            {testResult.text && (
              <p className="rounded-md border border-[#1b2430] bg-[#121216] p-3 text-sm leading-relaxed text-[#eef2f6]">
                {testResult.text}
              </p>
            )}
            <AttemptTraceTable attempts={testResult.attempts} />
          </div>
        )}
      </Panel>

      <Panel
        title={`Groq API Key Pool (${keys.length})`}
        subtitle="Keys stay encrypted/server-side. Same-org keys share org quotas, while multi-model fallback maximizes headroom."
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#8b9bb0]">
                <th className="pb-2.5 font-medium">Key</th>
                <th className="pb-2.5 font-medium">Source</th>
                <th className="pb-2.5 font-medium">Health</th>
                <th className="pb-2.5 font-medium">Req / Err / 429</th>
                <th className="pb-2.5 font-medium">Rate Header</th>
                <th className="pb-2.5 font-medium">Last Used</th>
                <th className="pb-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a222c]">
              {keys.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#5c6b7e]">
                    No Groq keys loaded. Set GROQ_API_KEYS in .env.local or add one below.
                  </td>
                </tr>
              )}
              {keys.map((k) => {
                const tone =
                  k.status === "healthy"
                    ? "green"
                    : k.status === "cooldown"
                      ? "amber"
                      : k.status === "invalid"
                        ? "red"
                        : "slate";
                return (
                  <tr key={k.id} className="hover:bg-[#131b24]/60">
                    <td className="py-3">
                      <div className="flex items-center gap-2">
                        <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
                        <div>
                          <div className="font-medium text-[#eef2f6]">{k.label}</div>
                          <div className="font-mono text-[11px] text-[#5c6b7e]">{k.masked}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3">
                      <StatusBadge tone={k.source === "env" ? "blue" : "slate"}>
                        {k.source.toUpperCase()}
                      </StatusBadge>
                    </td>
                    <td className="py-3">
                      <StatusBadge tone={tone} dot>
                        {k.status}
                      </StatusBadge>
                      {k.cooldownUntil && (
                        <div className="mt-1 text-[10px] text-amber-300">
                          Ready {formatRelativeTime(k.cooldownUntil)}
                        </div>
                      )}
                      {k.lastError && k.status !== "healthy" && (
                        <div className="mt-1 max-w-[180px] truncate text-[10px] text-rose-300">
                          {k.lastError}
                        </div>
                      )}
                    </td>
                    <td className="py-3 font-mono text-[#c5d1df]">
                      {k.requests} / {k.errors} / {k.rateLimitHits}
                    </td>
                    <td className="py-3 font-mono text-[11px] text-[#8b9bb0]">
                      {k.remainingRequests !== null && k.limitRequests !== null ? (
                        <div>
                          REQ {k.remainingRequests}/{k.limitRequests}
                        </div>
                      ) : (
                        <div>—</div>
                      )}
                      {k.remainingTokens !== null && k.limitTokens !== null && (
                        <div>
                          TOK {k.remainingTokens}/{k.limitTokens}
                        </div>
                      )}
                    </td>
                    <td className="py-3 text-[#8b9bb0]">{formatRelativeTime(k.lastUsedAt)}</td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleKey(k)}
                          disabled={busy === k.id}
                          className="rounded border border-white/15 px-2 py-1 text-[11px] text-[#c5d1df] hover:bg-[#1a2430]"
                        >
                          {k.enabled ? "Pause" : "Enable"}
                        </button>
                        <button
                          type="button"
                          onClick={() => resetKey(k)}
                          title="Reset cooldown/health"
                          className="rounded border border-white/15 p-1 text-[#8b9bb0] hover:bg-[#1a2430] hover:text-white"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        {k.source === "ui" && (
                          <button
                            type="button"
                            onClick={() => deleteKey(k)}
                            title="Delete key"
                            className="rounded border border-rose-500/30 p-1 text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <form onSubmit={addKey} className="mt-5 flex flex-wrap gap-2 border-t border-white/[0.08] pt-4">
          <input
            type="text"
            placeholder="Label (e.g. Backup Org Key)"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            className="w-48 rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
          />
          <input
            type="password"
            placeholder="gsk_... (stored AES-256-GCM encrypted)"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            className="min-w-[240px] flex-1 rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 font-mono text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy === "add-key"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3.5 py-2 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Key
          </button>
        </form>
      </Panel>

      <Panel
        title="Model Fallback Chain"
        subtitle={`Priority order used when rotating across models. Last synced: ${formatRelativeTime(lastModelSyncAt)}`}
        action={
          <button
            type="button"
            onClick={syncModels}
            disabled={busy === "sync-models"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#141c25] px-3 py-1.5 text-xs font-medium text-[#eef2f6] hover:bg-[#1b2531] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy === "sync-models" ? "animate-spin" : ""}`} />
            Sync Live Models
          </button>
        }
      >
        <div className="space-y-2">
          {models.map((m, idx) => (
            <div
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.08] bg-[#131b24] font-mono text-xs text-[#8b9bb0]">
                  {idx + 1}
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[#eef2f6]">{m.displayName}</span>
                    <StatusBadge
                      tone={
                        m.tier === "flagship"
                          ? "green"
                          : m.tier === "reasoning"
                            ? "blue"
                            : m.tier === "balanced"
                              ? "amber"
                              : "slate"
                      }
                    >
                      {m.tier}
                    </StatusBadge>
                    {!m.available && <StatusBadge tone="red">Unavailable</StatusBadge>}
                    {m.cooldownUntil && (
                      <StatusBadge tone="amber">
                        Cooldown {formatRelativeTime(m.cooldownUntil)}
                      </StatusBadge>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#5c6b7e]">
                    {m.id} · {m.contextWindow ? `${Math.round(m.contextWindow / 1024)}k ctx` : "—"} ·{" "}
                    {m.avgLatencyMs > 0 ? `${m.avgLatencyMs}ms avg` : "no latency yet"} ·{" "}
                    {m.successes} ok / {m.rateLimitHits} 429
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateModel(m.id, { direction: "up" })}
                  disabled={idx === 0 || busy === `m-${m.id}`}
                  className="rounded border border-white/15 p-1 text-[#8b9bb0] hover:bg-[#1a2430] disabled:opacity-30"
                  title="Move up"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateModel(m.id, { direction: "down" })}
                  disabled={idx === models.length - 1 || busy === `m-${m.id}`}
                  className="rounded border border-white/15 p-1 text-[#8b9bb0] hover:bg-[#1a2430] disabled:opacity-30"
                  title="Move down"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateModel(m.id, { enabled: !m.enabled })}
                  className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                    m.enabled
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-white/15 bg-[#141c25] text-[#8b9bb0]"
                  }`}
                >
                  {m.enabled ? "Enabled" : "Disabled"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

export function AttemptTraceTable({ attempts }: { attempts: AttemptTrace[] }) {
  if (attempts.length === 0) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[540px] text-left text-[11px]">
        <thead>
          <tr className="border-b border-white/[0.08] text-[#5c6b7e]">
            <th className="pb-1.5 font-medium">#</th>
            <th className="pb-1.5 font-medium">Model</th>
            <th className="pb-1.5 font-medium">Key</th>
            <th className="pb-1.5 font-medium">Status</th>
            <th className="pb-1.5 font-medium">Latency</th>
            <th className="pb-1.5 font-medium">Detail</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#161d26]">
          {attempts.map((a, i) => (
            <tr key={`${a.attempt}-${a.keyId}-${i}`}>
              <td className="py-1.5 font-mono text-[#8b9bb0]">{a.attempt}</td>
              <td className="py-1.5 font-mono text-[#c5d1df]">{a.modelId}</td>
              <td className="py-1.5 font-mono text-[#8b9bb0]">{a.keyMasked}</td>
              <td className="py-1.5">
                <StatusBadge
                  tone={
                    a.status === "success"
                      ? "green"
                      : a.status === "rate_limited" || a.status === "skipped_cooldown"
                        ? "amber"
                        : "red"
                  }
                >
                  {a.status}
                  {a.httpStatus ? ` (${a.httpStatus})` : ""}
                </StatusBadge>
              </td>
              <td className="py-1.5 font-mono text-[#8b9bb0]">{a.latencyMs}ms</td>
              <td className="max-w-[260px] truncate py-1.5 text-[#8b9bb0]" title={a.message}>
                {a.message}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
