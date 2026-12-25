"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Cpu,
  ExternalLink,
  FolderGit2,
  GitCommitHorizontal,
  LayoutDashboard,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Shuffle,
  SquareTerminal,
  Zap,
} from "lucide-react";
import type { CommitRunResult, PublicDashboardSnapshot } from "@/lib/types";
import { ActivityChart, ContributionHeatmap } from "./heatmap-and-charts";
import { formatRelativeTime, MetricCard, Panel, StatusBadge } from "./ui-primitives";
import { RouterView } from "./router-view";
import { ReposView } from "./repos-view";
import { ActivityView, SettingsView } from "./activity-and-settings";
import { ChatView } from "./chat-view";

type TabId = "overview" | "chat" | "repos" | "activity" | "settings" | "router";

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
  { id: "overview", label: "Overview", icon: <LayoutDashboard className="h-4 w-4 stroke-[1.5]" /> },
  { id: "chat", label: "AI Chat", icon: <SquareTerminal className="h-4 w-4 stroke-[1.5]" /> },
  { id: "repos", label: "Repos", icon: <FolderGit2 className="h-4 w-4 stroke-[1.5]" /> },
  { id: "activity", label: "Activity", icon: <Activity className="h-4 w-4 stroke-[1.5]" /> },
  { id: "router", label: "AI Router", icon: <Cpu className="h-4 w-4 stroke-[1.5]" /> },
  { id: "settings", label: "Settings", icon: <Settings className="h-4 w-4 stroke-[1.5]" /> },
];

function BrandMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <rect x="2" y="2" width="5.5" height="5.5" rx="1.2" fill="#27272a" />
      <rect x="9.25" y="2" width="5.5" height="5.5" rx="1.2" fill="#166534" />
      <rect x="16.5" y="2" width="5.5" height="5.5" rx="1.2" fill="#15803d" />
      <rect x="2" y="9.25" width="5.5" height="5.5" rx="1.2" fill="#166534" />
      <rect x="9.25" y="9.25" width="5.5" height="5.5" rx="1.2" fill="#22c55e" />
      <rect x="16.5" y="9.25" width="5.5" height="5.5" rx="1.2" fill="#27272a" />
      <rect x="2" y="16.5" width="5.5" height="5.5" rx="1.2" fill="#27272a" />
      <rect x="9.25" y="16.5" width="5.5" height="5.5" rx="1.2" fill="#15803d" />
      <rect x="16.5" y="16.5" width="5.5" height="5.5" rx="1.2" fill="#4ade80" />
    </svg>
  );
}

export function DashboardClient() {
  const [tab, setTab] = useState<TabId>("overview");
  const [snapshot, setSnapshot] = useState<PublicDashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [password, setPassword] = useState("");
  const [toast, setToast] = useState<{ msg: string; tone: "green" | "red" | "blue" } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const notify = useCallback((msg: string, tone: "green" | "red" | "blue" = "green") => {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 5000);
  }, []);

  const loadSnapshot = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (res.status === 401) {
        setAuthNeeded(true);
        setLoading(false);
        return;
      }
      const json = (await res.json()) as { ok: boolean; data?: PublicDashboardSnapshot };
      if (json.ok && json.data) {
        setSnapshot(json.data);
        setAuthNeeded(false);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      setPassword("");
      setAuthNeeded(false);
      await loadSnapshot();
    } else {
      notify("Invalid dashboard password", "red");
    }
  }

  async function toggleAutomation() {
    if (!snapshot) return;
    setBusyAction("toggle");
    try {
      const next = !snapshot.settings.automationEnabled;
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ automationEnabled: next }),
      });
      notify(next ? "Automation resumed." : "Automation paused.", "blue");
      await loadSnapshot();
    } finally {
      setBusyAction(null);
    }
  }

  async function commitRandomNow() {
    setBusyAction("random");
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
      if (json.ok && first?.committed) {
        notify(`Pushed commit to ${first.repoFullName} (${first.commitSha?.slice(0, 7)})!`, "green");
      } else {
        notify(first?.commitError ?? json.error ?? "Connect GitHub in Settings first.", "red");
      }
      await loadSnapshot();
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-xs text-zinc-400">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-zinc-500" />
        Loading GreenPulse AI…
      </div>
    );
  }

  if (authNeeded) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm space-y-4 rounded-xl border border-white/[0.08] bg-[#121216] p-6"
        >
          <div className="flex items-center gap-3">
            <div className="rounded-md border border-white/[0.08] bg-[#18181d] p-2 text-zinc-300">
              <Lock className="h-4 w-4 stroke-[1.5]" />
            </div>
            <div>
              <h1 className="text-sm font-medium text-zinc-100">GreenPulse AI</h1>
              <p className="text-xs text-zinc-400">Enter dashboard password</p>
            </div>
          </div>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoFocus
            className="h-10 w-full rounded-lg border border-white/10 bg-[#0a0a0c] px-3 text-sm text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
          />
          <button
            type="submit"
            className="h-9 w-full rounded-lg bg-zinc-100 text-xs font-semibold text-zinc-950 hover:bg-white"
          >
            Unlock
          </button>
        </form>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4 text-xs text-rose-400">
        Unable to load dashboard snapshot.
      </div>
    );
  }

  const m = snapshot.metrics;
  const plan = snapshot.settings.dailyPlan;
  const githubConnected = Boolean(snapshot.settings.githubUsername);

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <aside className="w-full shrink-0 border-b border-white/[0.08] bg-[#0e0e11] lg:w-56 lg:border-r lg:border-b-0">
        <div className="flex h-14 items-center gap-2.5 px-4 lg:border-b lg:border-white/[0.08]">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#141418]">
            <BrandMark />
          </div>
          <div>
            <div className="text-sm font-medium leading-tight text-zinc-100">GreenPulse</div>
            <div className="text-[11px] leading-tight text-zinc-500">README Studio</div>
          </div>
        </div>

        <nav className="flex gap-1 overflow-x-auto px-3 py-2 lg:flex-col lg:gap-1 lg:py-4">
          {NAV_ITEMS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex h-9 items-center gap-2.5 rounded-md px-3 text-xs font-medium whitespace-nowrap transition ${
                  active
                    ? "bg-[#1a1a20] text-zinc-100 ring-1 ring-inset ring-white/[0.08]"
                    : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                }`}
              >
                <span className={active ? "text-emerald-400" : "text-zinc-500"}>{item.icon}</span>
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="hidden space-y-2 border-t border-white/[0.08] p-4 text-[11px] text-zinc-400 lg:block">
          <div className="flex items-center justify-between">
            <span>GitHub</span>
            <span className="truncate font-mono text-zinc-200">
              {snapshot.settings.githubUsername ? `@${snapshot.settings.githubUsername}` : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Today Plan</span>
            <span className="font-mono text-emerald-400 tabular-nums">
              {m.commitsToday}/{m.plannedToday}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>AI Keys</span>
            <span className="font-mono text-zinc-200 tabular-nums">
              {m.healthyKeys}/{m.totalKeys}
            </span>
          </div>
          <div className="pt-2">
            <StatusBadge
              tone={snapshot.storageBackend === "upstash-redis" ? "green" : "amber"}
              dot
            >
              {snapshot.storageBackend === "upstash-redis" ? "Cloud Redis" : "Temp Memory"}
            </StatusBadge>
          </div>
        </div>
      </aside>

      <main className="flex-1 p-4 sm:p-6 lg:p-8">
        <div className="mx-auto max-w-6xl space-y-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-medium tracking-tight text-zinc-100">
                {NAV_ITEMS.find((n) => n.id === tab)?.label}
              </h1>
              <p className="mt-0.5 text-xs text-zinc-400">
                {plan
                  ? `Today's natural target: ${plan.targetCommits} commit${plan.targetCommits === 1 ? "" : "s"} (${snapshot.settings.minCommitsPerDay}–${snapshot.settings.maxCommitsPerDay}/day randomized across repos).`
                  : "Smart GitHub README automation with natural randomized pacing."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {githubConnected && tab === "overview" && (
                <button
                  type="button"
                  onClick={() => void commitRandomNow()}
                  disabled={busyAction === "random"}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
                >
                  <Shuffle className="h-3.5 w-3.5 stroke-[1.5]" />
                  {busyAction === "random" ? "Committing..." : "Commit Random Now"}
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleAutomation()}
                disabled={busyAction === "toggle"}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition ${
                  snapshot.settings.automationEnabled
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15"
                    : "border-white/10 bg-[#18181d] text-zinc-300 hover:bg-[#222229]"
                }`}
              >
                {snapshot.settings.automationEnabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5 stroke-[1.5]" /> Active
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 stroke-[1.5]" /> Paused
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void loadSnapshot()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/10 bg-[#18181d] px-2.5 text-xs text-zinc-300 hover:bg-[#222229]"
              >
                <RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
              </button>
            </div>
          </header>

          {snapshot.storageWarning && (
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.08] px-4 py-2.5 text-xs text-amber-200">
              {snapshot.storageWarning}
            </div>
          )}

          {toast && (
            <div
              className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
                toast.tone === "green"
                  ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-200"
                  : toast.tone === "red"
                    ? "border-rose-500/25 bg-rose-500/[0.08] text-rose-200"
                    : "border-white/15 bg-[#18181d] text-zinc-200"
              }`}
            >
              {toast.msg}
            </div>
          )}

          {tab === "overview" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard
                  label="Commits Today"
                  value={`${m.commitsToday}/${m.plannedToday}`}
                  sublabel={`Random range ${snapshot.settings.minCommitsPerDay}–${snapshot.settings.maxCommitsPerDay}/day`}
                  icon={<GitCommitHorizontal className="h-4 w-4 stroke-[1.5]" />}
                />
                <MetricCard
                  label="Connected Repos"
                  value={snapshot.repos.length}
                  sublabel={`${snapshot.repos.filter((r) => r.enabled).length} active in rotation`}
                  icon={<FolderGit2 className="h-4 w-4 stroke-[1.5]" />}
                />
                <MetricCard
                  label="Groq Key Pool"
                  value={`${m.healthyKeys}/${m.totalKeys}`}
                  sublabel={`${m.healthyModels} active model(s)`}
                  icon={<Zap className="h-4 w-4 stroke-[1.5]" />}
                />
                <MetricCard
                  label="Total Commits"
                  value={m.totalCommits}
                  sublabel={`${m.totalTokens.toLocaleString()} tokens used`}
                  icon={<Activity className="h-4 w-4 stroke-[1.5]" />}
                />
              </div>

              <Panel
                title="Contribution Activity"
                subtitle={
                  plan?.plannedHours?.length
                    ? `Today's randomized slots: ${plan.plannedHours.map((h) => `${String(h).padStart(2, "0")}:00`).join(", ")} (${snapshot.settings.timezone})`
                    : "Tracked commits pushed by GreenPulse AI (last 26 weeks)."
                }
                action={
                  <button
                    type="button"
                    onClick={() => setTab(githubConnected ? "chat" : "settings")}
                    className="h-8 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white"
                  >
                    {githubConnected ? "Open AI Chat" : "Connect GitHub"}
                  </button>
                }
              >
                <ContributionHeatmap data={snapshot.heatmap} />
              </Panel>

              <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
                <Panel
                  className="xl:col-span-3"
                  title="14-Day Activity"
                  subtitle="Daily live commits vs. previews."
                >
                  <ActivityChart series={snapshot.dailySeries} />
                </Panel>

                <Panel
                  className="xl:col-span-2"
                  title="Recent Commits & Events"
                  action={
                    <button
                      type="button"
                      onClick={() => setTab("activity")}
                      className="text-xs text-zinc-400 hover:text-white"
                    >
                      View all
                    </button>
                  }
                >
                  {snapshot.activities.length === 0 ? (
                    <div className="py-8 text-center text-xs text-zinc-500">
                      No commits yet. Connect GitHub in Settings, then click Commit Random Now.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {snapshot.activities.slice(0, 6).map((a) => (
                        <div
                          key={a.id}
                          className="rounded-lg border border-white/[0.06] bg-[#0a0a0c] px-3 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <StatusBadge
                              tone={
                                a.status === "success"
                                  ? "green"
                                  : a.status === "warning"
                                    ? "amber"
                                    : a.status === "error"
                                      ? "red"
                                      : "slate"
                              }
                            >
                              {a.type}
                            </StatusBadge>
                            <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                              {formatRelativeTime(a.timestamp)}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs text-zinc-300">{a.summary}</p>
                          {a.commitUrl && (
                            <a
                              href={a.commitUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:underline"
                            >
                              {a.commitSha?.slice(0, 7)} <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>
              </div>
            </div>
          )}

          {tab === "chat" && (
            <ChatView snapshot={snapshot} onRefresh={loadSnapshot} notify={notify} />
          )}

          {tab === "repos" && (
            <ReposView
              repos={snapshot.repos}
              githubConnected={githubConnected}
              onRefresh={loadSnapshot}
              notify={notify}
            />
          )}

          {tab === "router" && (
            <RouterView
              keys={snapshot.keys}
              models={snapshot.models}
              lastModelSyncAt={snapshot.settings.lastModelSyncAt}
              onRefresh={loadSnapshot}
              notify={notify}
            />
          )}

          {tab === "activity" && <ActivityView activities={snapshot.activities} />}

          {tab === "settings" && (
            <SettingsView snapshot={snapshot} onRefresh={loadSnapshot} notify={notify} />
          )}
        </div>
      </main>
    </div>
  );
}
