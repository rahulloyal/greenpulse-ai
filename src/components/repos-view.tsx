"use client";

import React, { useState } from "react";
import {
  ExternalLink,
  Eye,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  Import,
  Plus,
  Trash2,
} from "lucide-react";
import type { CommitRunResult, ManagedRepo, UpdateMode } from "@/lib/types";
import { formatRelativeTime, Modal, Panel, StatusBadge } from "./ui-primitives";
import { AttemptTraceTable } from "./router-view";

const MODE_OPTIONS: Array<{ value: UpdateMode; label: string }> = [
  { value: "health-digest", label: "Health Digest" },
  { value: "til-insight", label: "Engineering Note (TIL)" },
  { value: "changelog-brief", label: "Maintenance Brief" },
  { value: "roadmap-note", label: "Roadmap Idea" },
  { value: "profile-sync", label: "Profile README Focus" },
];

interface GithubImportedRepo {
  owner: string;
  repo: string;
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
  isFork: boolean;
  description: string;
  language: string;
  homepage: string;
}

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
  const [owner, setOwner] = useState("");
  const [repoName, setRepoName] = useState("");
  const [branch, setBranch] = useState("main");
  const [mode, setMode] = useState<UpdateMode>("health-digest");
  const [demoUrl, setDemoUrl] = useState("");
  const [customFocus, setCustomFocus] = useState("");
  const [language, setLanguage] = useState("TypeScript");
  const [importModal, setImportModal] = useState(false);
  const [githubList, setGithubList] = useState<GithubImportedRepo[]>([]);
  const [previewResult, setPreviewResult] = useState<CommitRunResult | null>(null);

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
          customFocus: customFocus.trim(),
          language: language.trim() || "General",
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Failed to add repository", "red");
        return;
      }
      setOwner("");
      setRepoName("");
      setDemoUrl("");
      setCustomFocus("");
      notify(`Added ${owner}/${repoName}.`, "green");
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function openImportModal() {
    setBusyId("import");
    try {
      const res = await fetch("/api/repos/github");
      const json = (await res.json()) as {
        ok: boolean;
        repos?: GithubImportedRepo[];
        error?: string;
      };
      if (!json.ok) {
        notify(json.error ?? "Could not fetch GitHub repos", "red");
        return;
      }
      setGithubList(json.repos ?? []);
      setImportModal(true);
    } finally {
      setBusyId(null);
    }
  }

  async function importOne(r: GithubImportedRepo) {
    setBusyId(`imp-${r.fullName}`);
    try {
      const res = await fetch("/api/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner: r.owner,
          repo: r.repo,
          defaultBranch: r.defaultBranch,
          isPrivate: r.isPrivate,
          isFork: r.isFork,
          description: r.description,
          language: r.language,
          demoUrl: r.homepage,
          mode: r.repo.toLowerCase() === r.owner.toLowerCase() ? "profile-sync" : "health-digest",
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        notify(json.error ?? "Import failed", "red");
        return;
      }
      notify(`Imported ${r.fullName}`, "green");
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
      notify(`Removed ${fullName}`, "blue");
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function runRepo(id: string, dryRun: boolean) {
    setBusyId(`${dryRun ? "dry" : "commit"}-${id}`);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(id)}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun }),
      });
      const json = (await res.json()) as { ok: boolean; result?: CommitRunResult; error?: string };
      if (json.result) setPreviewResult(json.result);
      if (json.ok) {
        notify(
          dryRun
            ? `Dry-run preview generated for ${json.result?.repoFullName}`
            : json.result?.committed
              ? `Committed to ${json.result.repoFullName}!`
              : json.result?.warning ?? "No commit needed.",
          "green",
        );
      } else {
        notify(json.result?.commitError ?? json.error ?? "Run failed", "red");
      }
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <Panel
        title="Add Repository"
        subtitle="Only standalone (non-fork) repos on their default branch count toward your GitHub green boxes."
        action={
          <button
            type="button"
            onClick={openImportModal}
            disabled={!githubConnected || busyId === "import"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
          >
            <Import className="h-3.5 w-3.5" />
            {githubConnected ? "Import from GitHub" : "Connect Token in Settings"}
          </button>
        }
      >
        <form onSubmit={addManualRepo} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input
            type="text"
            placeholder="Owner (e.g. rahul)"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            required
            className="rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
          />
          <input
            type="text"
            placeholder="Repo name (e.g. my-app)"
            value={repoName}
            onChange={(e) => setRepoName(e.target.value)}
            required
            className="rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
          />
          <input
            type="text"
            placeholder="Default branch (main)"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className="rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
          />
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as UpdateMode)}
            className="rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] focus:border-emerald-500/60 focus:outline-none"
          >
            {MODE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Stack / Language (TypeScript)"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
          />
          <input
            type="url"
            placeholder="Optional live demo URL (https://...)"
            value={demoUrl}
            onChange={(e) => setDemoUrl(e.target.value)}
            className="rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none"
          />
          <input
            type="text"
            placeholder="AI focus hint (e.g. Next.js perf, clean API design)"
            value={customFocus}
            onChange={(e) => setCustomFocus(e.target.value)}
            className="rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3 py-2 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:border-emerald-500/60 focus:outline-none sm:col-span-2"
          />
          <button
            type="submit"
            disabled={busyId === "add"}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#05120a] transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Repository
          </button>
        </form>
      </Panel>

      <Panel
        title={`Managed Repositories (${repos.length})`}
        subtitle="Edits only touch the safe marker block between GREENPULSE:START and GREENPULSE:END."
      >
        {repos.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.08] bg-[#0a0a0c] py-12 text-center text-xs text-[#5c6b7e]">
            No repositories added yet. Import from GitHub or add one manually above to run dry-run previews!
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {repos.map((r) => (
              <div
                key={r.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#0a0a0c] p-4"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-[#eef2f6]">
                          {r.fullName}
                        </span>
                        <StatusBadge tone={r.enabled ? "green" : "slate"} dot>
                          {r.enabled ? "Active" : "Paused"}
                        </StatusBadge>
                        {r.isPrivate && <StatusBadge tone="amber">Private</StatusBadge>}
                        {r.isFork && <StatusBadge tone="red">Fork (ignored)</StatusBadge>}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[#8b9bb0]">
                        <span className="inline-flex items-center gap-1">
                          <GitBranch className="h-3 w-3" /> {r.defaultBranch}
                        </span>
                        <span>{r.language}</span>
                        <span>{r.totalCommits} commits</span>
                        <span>Updated {formatRelativeTime(r.lastUpdatedAt)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteRepo(r.id, r.fullName)}
                      className="rounded p-1 text-[#5c6b7e] hover:bg-rose-500/10 hover:text-rose-400"
                      title="Remove repository"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {r.demoUrl && (
                    <div className="flex items-center gap-2 text-[11px] text-[#8b9bb0]">
                      <Globe className="h-3 w-3 text-sky-400" />
                      <span className="truncate">{r.demoUrl}</span>
                      {r.lastDemoStatus && (
                        <StatusBadge tone={r.lastDemoStatus < 400 ? "green" : "amber"}>
                          HTTP {r.lastDemoStatus} · {r.lastDemoLatencyMs ?? 0}ms
                        </StatusBadge>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <select
                      value={r.mode}
                      onChange={(e) => patchRepo(r.id, { mode: e.target.value as UpdateMode })}
                      className="rounded-md border border-white/[0.08] bg-[#121216] px-2.5 py-1.5 text-xs text-[#eef2f6] focus:outline-none"
                    >
                      {MODE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      defaultValue={r.customFocus}
                      placeholder="Custom focus note..."
                      onBlur={(e) => {
                        if (e.target.value !== r.customFocus) {
                          patchRepo(r.id, { customFocus: e.target.value });
                        }
                      }}
                      className="rounded-md border border-white/[0.08] bg-[#121216] px-2.5 py-1.5 text-xs text-[#eef2f6] placeholder-[#5c6b7e] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1b2430] pt-3">
                  <button
                    type="button"
                    onClick={() => patchRepo(r.id, { enabled: !r.enabled })}
                    disabled={r.isFork}
                    className="rounded-md border border-white/15 px-2.5 py-1.5 text-[11px] font-medium text-[#c5d1df] hover:bg-[#1a2430] disabled:opacity-40"
                  >
                    {r.enabled ? "Pause Rotation" : "Enable Rotation"}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => runRepo(r.id, true)}
                      disabled={busyId === `dry-${r.id}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/35 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {busyId === `dry-${r.id}` ? "Generating..." : "Dry-Run Preview"}
                    </button>
                    <button
                      type="button"
                      onClick={() => runRepo(r.id, false)}
                      disabled={busyId === `commit-${r.id}` || !githubConnected}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-[#05120a] hover:bg-emerald-400 disabled:opacity-40"
                    >
                      <GitCommitHorizontal className="h-3.5 w-3.5" />
                      {busyId === `commit-${r.id}` ? "Committing..." : "Commit Now"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Modal
        open={importModal}
        title="Import Repositories from GitHub"
        onClose={() => setImportModal(false)}
      >
        <div className="space-y-2">
          {githubList.map((r) => {
            const exists = repos.some((m) => m.fullName.toLowerCase() === r.fullName.toLowerCase());
            return (
              <div
                key={r.fullName}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0a0a0c] px-3.5 py-2.5"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-medium text-[#eef2f6]">
                      {r.fullName}
                    </span>
                    {r.isPrivate && <StatusBadge tone="amber">Private</StatusBadge>}
                    {r.isFork && <StatusBadge tone="red">Fork</StatusBadge>}
                  </div>
                  <div className="text-[11px] text-[#5c6b7e]">
                    {r.language} · branch: {r.defaultBranch}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={exists || busyId === `imp-${r.fullName}`}
                  onClick={() => importOne(r)}
                  className="rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                >
                  {exists ? "Added" : "Import"}
                </button>
              </div>
            );
          })}
        </div>
      </Modal>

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
                    ? "Dry-Run Ready"
                    : "Failed"}
              </StatusBadge>
              <StatusBadge tone="blue">{previewResult.routerResult.modelUsed || "none"}</StatusBadge>
              <StatusBadge tone="slate">{previewResult.routerResult.keyMasked || "n/a"}</StatusBadge>
              {previewResult.commitUrl && (
                <a
                  href={previewResult.commitUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  View commit <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {previewResult.warning && (
              <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                {previewResult.warning}
              </p>
            )}
            {previewResult.commitError && (
              <p className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {previewResult.commitError}
              </p>
            )}
            <div className="text-xs text-[#8b9bb0]">
              Commit message:{" "}
              <code className="rounded bg-[#141c25] px-1.5 py-0.5 font-mono text-[#eef2f6]">
                {previewResult.commitMessage}
              </code>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <div className="mb-1 text-[11px] font-medium text-[#8b9bb0]">Before</div>
                <pre className="max-h-64 overflow-auto rounded-lg border border-white/[0.08] bg-[#0a0a0c] p-3 font-mono text-[11px] whitespace-pre-wrap text-[#8b9bb0]">
                  {previewResult.beforeBlock ?? "(No existing GREENPULSE marker block — will append cleanly)"}
                </pre>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium text-emerald-400">After</div>
                <pre className="max-h-64 overflow-auto rounded-lg border border-emerald-500/25 bg-[#07120c] p-3 font-mono text-[11px] whitespace-pre-wrap text-[#d1fae5]">
                  {previewResult.afterBlock || "(empty)"}
                </pre>
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-[#eef2f6]">
                Groq Failover Attempt Trace
              </div>
              <AttemptTraceTable attempts={previewResult.routerResult.attempts} />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
