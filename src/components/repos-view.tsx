"use client";

import React, { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  GitBranch,
  GitCommitHorizontal,
  Plus,
  RefreshCw,
  Shuffle,
  Trash2,
} from "lucide-react";
import type { CommitRunResult, ManagedRepo, UpdateMode } from "@/lib/types";
import { formatRelativeTime, Modal, Panel, StatusBadge } from "./ui-primitives";
import { AttemptTraceTable } from "./router-view";

const MODE_OPTIONS: Array<{ value: UpdateMode; label: string }> = [
  { value: "health-digest", label: "Health Digest" },
  { value: "til-insight", label: "Engineering Note" },
  { value: "changelog-brief", label: "Maintenance Brief" },
  { value: "roadmap-note", label: "Roadmap Idea" },
  { value: "profile-sync", label: "Profile Focus" },
];

export function ReposView({
  repos,
  githubConnected,
  onRefresh,
  notify,
}: {
  repos: ManagedRepo[];
  githubConnected: boolean;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: "green" | "red" | "blue") => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [owner, setOwner] = useState("");
  const [repoName, setRepoName] = useState("");
  const [branch, setBranch] = useState("main");
  const [mode, setMode] = useState<UpdateMode>("health-digest");
  const [demoUrl, setDemoUrl] = useState("");
  const [previewResult, setPreviewResult] = useState<CommitRunResult | null>(null);

  async function syncAllRepos() {
    setBusyId("sync-all");
    try {
      const res = await fetch("/api/repos/sync", { method: "POST" });
      const json = (await res.json()) as {
        ok: boolean;
        added?: number;
        total?: number;
        error?: string;
      };
      if (!json.ok) {
        notify(json.error ?? "Could not sync repos.", "red");
        return;
      }
      notify(`Synced ${json.total ?? 0} standalone repo(s) (${json.added ?? 0} new).`, "green");
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function commitRandomNow() {
    setBusyId("random");
    try {
      const res = await fetch("/api/repos/random-commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count: 1, dryRun: false }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        results?: CommitRunResult[];
        error?: string;
      };
      const first = json.results?.[0];
      if (first) setPreviewResult(first);
      if (json.ok && first?.committed) {
        notify(`Committed to ${first.repoFullName}!`, "green");
      } else {
        notify(first?.commitError ?? json.error ?? "Random commit failed.", "red");
      }
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function addManualRepo(e: React.FormEvent) {
    e.preventDefault();
    if (!owner.trim() || !repoName.trim()) return;
    setBusyId("add");
    try {
      const res = await fetch("/api/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner: owner.trim(),
          repo: repoName.trim(),
          defaultBranch: branch.trim() || "main",
          mode,
          demoUrl: demoUrl.trim(),
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Failed to add repo", "red");
        return;
      }
      setOwner("");
      setRepoName("");
      setDemoUrl("");
      setShowManual(false);
      notify(`Added ${owner}/${repoName}.`, "green");
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function patchRepo(id: string, patch: Partial<ManagedRepo>) {
    setBusyId(`p-${id}`);
    try {
      await fetch("/api/repos", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function deleteRepo(id: string, fullName: string) {
    setBusyId(`d-${id}`);
    try {
      await fetch(`/api/repos?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      notify(`Removed ${fullName}.`, "blue");
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function runRepo(r: ManagedRepo, dryRun: boolean) {
    setBusyId(`${dryRun ? "dry" : "commit"}-${r.id}`);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(r.id)}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dryRun,
          repoSnapshot: {
            owner: r.owner,
            repo: r.repo,
            fullName: r.fullName,
            defaultBranch: r.defaultBranch,
            readmePath: r.readmePath,
            mode: r.mode,
            enabled: r.enabled,
            isPrivate: r.isPrivate,
            isFork: r.isFork,
            demoUrl: r.demoUrl,
            customFocus: r.customFocus,
            description: r.description,
            language: r.language,
          },
        }),
      });
      const json = (await res.json()) as { ok: boolean; result?: CommitRunResult; error?: string };
      if (json.result) setPreviewResult(json.result);
      if (json.ok) {
        notify(
          dryRun
            ? `Preview ready for ${r.fullName}.`
            : json.result?.committed
              ? `Committed to ${r.fullName}!`
              : json.result?.warning ?? "No change needed.",
          "green",
        );
      } else {
        notify(json.result?.commitError ?? json.error ?? "Run failed.", "red");
      }
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Clean single action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#121216] p-4">
        <div className="space-y-0.5">
          <div className="text-sm font-medium text-zinc-100">
            {repos.length} standalone repositor{repos.length === 1 ? "y" : "ies"}
          </div>
          <p className="text-xs text-zinc-400">
            Auto-rotation picks random active repos daily. Only the marker block in README.md is edited.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void syncAllRepos()}
            disabled={!githubConnected || busyId === "sync-all"}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/15 bg-[#18181d] px-3 text-xs font-medium text-zinc-200 hover:bg-[#222229] disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 stroke-[1.5] ${busyId === "sync-all" ? "animate-spin" : ""}`} />
            {busyId === "sync-all" ? "Syncing..." : "Sync All Repos"}
          </button>
          <button
            type="button"
            onClick={() => void commitRandomNow()}
            disabled={!githubConnected || busyId === "random"}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
          >
            <Shuffle className="h-3.5 w-3.5 stroke-[1.5]" />
            {busyId === "random" ? "Committing..." : "Commit Random Now"}
          </button>
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="inline-flex h-9 items-center gap-1 rounded-md border border-white/10 px-2.5 text-xs text-zinc-400 hover:text-zinc-100"
          >
            <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
            Manual
            {showManual ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {showManual && (
        <Panel title="Add Repository Manually">
          <form onSubmit={addManualRepo} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <input
              type="text"
              placeholder="owner"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              required
              className="h-9 rounded-md border border-white/10 bg-[#0a0a0c] px-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
            <input
              type="text"
              placeholder="repo-name"
              value={repoName}
              onChange={(e) => setRepoName(e.target.value)}
              required
              className="h-9 rounded-md border border-white/10 bg-[#0a0a0c] px-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
            <input
              type="text"
              placeholder="branch (main)"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="h-9 rounded-md border border-white/10 bg-[#0a0a0c] px-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
            />
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as UpdateMode)}
              className="h-9 rounded-md border border-white/10 bg-[#0a0a0c] px-3 text-xs text-zinc-100 focus:outline-none"
            >
              {MODE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busyId === "add"}
              className="h-9 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
            >
              Add Repo
            </button>
          </form>
        </Panel>
      )}

      {repos.length === 0 ? (
        <Panel>
          <div className="py-10 text-center text-xs text-zinc-400">
            {githubConnected
              ? "Click Sync All Repos above to import all your standalone GitHub repos in one click."
              : "Connect your GitHub token in Settings — all your standalone repos will auto-import immediately."}
          </div>
        </Panel>
      ) : (
        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#121216]">
          {repos.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-white/[0.02]"
            >
              <div className="min-w-[200px] space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium text-zinc-100">{r.fullName}</span>
                  <StatusBadge tone={r.enabled ? "green" : "slate"} dot>
                    {r.enabled ? "Active" : "Paused"}
                  </StatusBadge>
                  {r.isPrivate && <StatusBadge tone="amber">Private</StatusBadge>}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                  <span className="inline-flex items-center gap-1">
                    <GitBranch className="h-3 w-3" /> {r.defaultBranch}
                  </span>
                  <span>{r.language}</span>
                  <span className="tabular-nums">{r.totalCommits} commits</span>
                  <span>Last: {formatRelativeTime(r.lastUpdatedAt)}</span>
                  {r.lastCommitUrl && (
                    <a
                      href={r.lastCommitUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                    >
                      {r.lastCommitSha?.slice(0, 7)} <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={r.mode}
                  onChange={(e) => void patchRepo(r.id, { mode: e.target.value as UpdateMode })}
                  aria-label={`Update mode for ${r.fullName}`}
                  className="h-8 rounded-md border border-white/10 bg-[#0a0a0c] px-2 text-xs text-zinc-200 focus:outline-none"
                >
                  {MODE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void patchRepo(r.id, { enabled: !r.enabled })}
                  className="h-8 rounded-md border border-white/10 bg-[#18181d] px-2.5 text-[11px] text-zinc-300 hover:bg-[#222229]"
                >
                  {r.enabled ? "Pause" : "Enable"}
                </button>
                <button
                  type="button"
                  onClick={() => void runRepo(r, true)}
                  disabled={busyId === `dry-${r.id}`}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-white/15 bg-[#18181d] px-2.5 text-[11px] font-medium text-zinc-200 hover:bg-[#222229] disabled:opacity-40"
                >
                  <Eye className="h-3.5 w-3.5 stroke-[1.5]" />
                  {busyId === `dry-${r.id}` ? "…" : "Preview"}
                </button>
                <button
                  type="button"
                  onClick={() => void runRepo(r, false)}
                  disabled={busyId === `commit-${r.id}` || !githubConnected}
                  className="inline-flex h-8 items-center gap-1 rounded-md bg-zinc-100 px-2.5 text-[11px] font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
                >
                  <GitCommitHorizontal className="h-3.5 w-3.5 stroke-[1.5]" />
                  {busyId === `commit-${r.id}` ? "…" : "Commit"}
                </button>
                <button
                  type="button"
                  onClick={() => void deleteRepo(r.id, r.fullName)}
                  className="rounded p-1.5 text-zinc-500 hover:bg-rose-500/10 hover:text-rose-400"
                  title="Remove repo"
                >
                  <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(previewResult)}
        title={
          previewResult
            ? `${previewResult.committed ? "Committed" : "Preview"}: ${previewResult.repoFullName}`
            : ""
        }
        onClose={() => setPreviewResult(null)}
      >
        {previewResult && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusBadge tone={previewResult.ok ? "green" : "red"} dot>
                {previewResult.committed
                  ? "Live Commit Pushed"
                  : previewResult.ok
                    ? "Preview Ready"
                    : "Failed"}
              </StatusBadge>
              <StatusBadge tone="slate">{previewResult.routerResult.modelUsed || "none"}</StatusBadge>
              <StatusBadge tone="slate">{previewResult.routerResult.keyMasked || "n/a"}</StatusBadge>
              {previewResult.commitUrl && (
                <a
                  href={previewResult.commitUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  View commit on GitHub <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {previewResult.warning && (
              <p className="rounded-lg border border-amber-500/25 bg-amber-500/[0.08] px-3 py-2 text-xs text-amber-200">
                {previewResult.warning}
              </p>
            )}
            {previewResult.commitError && (
              <p className="rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-3 py-2 text-xs text-rose-200">
                {previewResult.commitError}
              </p>
            )}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <div className="mb-1 text-[11px] font-medium text-zinc-400">Before</div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-white/[0.08] bg-[#0a0a0c] p-3 font-mono text-[11px] whitespace-pre-wrap text-zinc-400">
                  {previewResult.beforeBlock ?? "(No existing marker block — will append cleanly)"}
                </pre>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium text-emerald-400">After</div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-emerald-500/25 bg-[#0e1511] p-3 font-mono text-[11px] whitespace-pre-wrap text-emerald-100">
                  {previewResult.afterBlock || "(empty)"}
                </pre>
              </div>
            </div>
            <AttemptTraceTable attempts={previewResult.routerResult.attempts} />
          </div>
        )}
      </Modal>
    </div>
  );
}
