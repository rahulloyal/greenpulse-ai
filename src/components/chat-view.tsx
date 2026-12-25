"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Bot,
  Check,
  ExternalLink,
  Eye,
  GitCommitHorizontal,
  MessageSquarePlus,
  Shuffle,
} from "lucide-react";
import type {
  ChatHistoryMessage,
  ChatProposedAction,
  ChatResponsePayload,
  CommitRunResult,
  PublicDashboardSnapshot,
} from "@/lib/types";
import { StatusBadge } from "./ui-primitives";

interface UiMessage extends ChatHistoryMessage {
  id: string;
  zeroTokenLocal?: boolean;
  modelUsed?: string;
  tokensTotal?: number;
  latencyMs?: number;
  proposedAction?: ChatProposedAction | null;
  executedText?: string;
  executedUrl?: string | null;
}

const STORAGE_KEY = "greenpulse:chat:v2";
const SUGGESTIONS = [
  "status",
  "repos",
  "history",
  "commit random",
  "What happened today?",
];

function makeWelcome(): UiMessage {
  return {
    id: "welcome",
    role: "assistant",
    content:
      "Hey! I know your connected repos, daily random plan, Groq keys, and recent commits. Ask me anything, check status at 0 tokens, or tell me to push a commit.",
    zeroTokenLocal: true,
    modelUsed: "assistant",
    tokensTotal: 0,
  };
}

function readSavedChat(): { messages: UiMessage[]; tokens: number } {
  if (typeof window === "undefined") {
    return { messages: [makeWelcome()], tokens: 0 };
  }
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as { messages?: UiMessage[]; tokens?: number };
      return {
        messages:
          Array.isArray(parsed.messages) && parsed.messages.length > 0
            ? parsed.messages
            : [makeWelcome()],
        tokens: typeof parsed.tokens === "number" ? parsed.tokens : 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { messages: [makeWelcome()], tokens: 0 };
}

export function ChatView({
  snapshot,
  onRefresh,
  notify,
}: {
  snapshot: PublicDashboardSnapshot;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: "green" | "red" | "blue") => void;
}) {
  const [messages, setMessages] = useState<UiMessage[]>(() => readSavedChat().messages);
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState("auto");
  const [sending, setSending] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [sessionTokens, setSessionTokens] = useState<number>(() => readSavedChat().tokens);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const counterRef = useRef(100);

  function nextId(prefix: string): string {
    counterRef.current += 1;
    return `${prefix}-${counterRef.current}`;
  }

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ messages: messages.slice(-30), tokens: sessionTokens }),
      );
    } catch {
      // ignore quota errors
    }
  }, [messages, sessionTokens]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  function startNewChat() {
    setMessages([makeWelcome()]);
    setSessionTokens(0);
    setInput("");
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    notify("Started a new chat.", "blue");
  }

  async function sendMessage(rawText?: string) {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const userMsg: UiMessage = {
      id: nextId("u"),
      role: "user",
      content: text,
    };

    const historyToSend: ChatHistoryMessage[] = messages
      .filter((m) => m.id !== "welcome")
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    if (!rawText) setInput("");
    setSending(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          history: historyToSend,
          modelId: selectedModel,
          // Live context snapshot so AI always knows your repos/commits even on cold serverless starts
          context: {
            githubUsername: snapshot.settings.githubUsername,
            automationEnabled: snapshot.settings.automationEnabled,
            commitsToday: snapshot.metrics.commitsToday,
            plannedToday: snapshot.metrics.plannedToday,
            repos: snapshot.repos.slice(0, 25).map((r) => ({
              id: r.id,
              fullName: r.fullName,
              defaultBranch: r.defaultBranch,
              mode: r.mode,
              enabled: r.enabled,
              language: r.language,
              totalCommits: r.totalCommits,
              lastUpdatedAt: r.lastUpdatedAt,
            })),
            recentActivities: snapshot.activities.slice(0, 10).map((a) => ({
              type: a.type,
              status: a.status,
              summary: a.summary,
              timestamp: a.timestamp,
              repoFullName: a.repoFullName,
            })),
          },
        }),
      });
      const json = (await res.json()) as ChatResponsePayload & { error?: string };
      setSessionTokens((t) => t + (json.tokensTotal || 0));

      setMessages((prev) => [
        ...prev,
        {
          id: nextId("a"),
          role: "assistant",
          content: json.reply || json.error || "Could not get a response right now.",
          zeroTokenLocal: json.zeroTokenLocal,
          modelUsed: json.modelUsed,
          tokensTotal: json.tokensTotal,
          latencyMs: json.latencyMs,
          proposedAction: json.proposedAction,
        },
      ]);
      await onRefresh();
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId("e"),
          role: "assistant",
          content: "Network error reaching the AI service. Please try again.",
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function executeProposed(msgId: string, action: ChatProposedAction, dryRun: boolean) {
    setActionBusyId(`${msgId}-${dryRun ? "dry" : "commit"}`);
    try {
      const matchedRepo = snapshot.repos.find(
        (r) =>
          r.id === action.repoId ||
          r.fullName.toLowerCase() === action.repoFullName.toLowerCase(),
      );

      const res =
        action.type === "random-commit" && !dryRun
          ? await fetch("/api/repos/random-commit", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                count: 1,
                dryRun: false,
                preferredModelId: selectedModel !== "auto" ? selectedModel : undefined,
              }),
            })
          : await fetch(`/api/repos/${encodeURIComponent(action.repoId)}/run`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                dryRun,
                customNote: action.customNote || undefined,
                preferredModelId: selectedModel !== "auto" ? selectedModel : undefined,
                repoSnapshot: matchedRepo
                  ? {
                      owner: matchedRepo.owner,
                      repo: matchedRepo.repo,
                      fullName: matchedRepo.fullName,
                      defaultBranch: matchedRepo.defaultBranch,
                      readmePath: matchedRepo.readmePath,
                      mode: action.mode,
                      enabled: matchedRepo.enabled,
                      isPrivate: matchedRepo.isPrivate,
                      isFork: matchedRepo.isFork,
                      demoUrl: matchedRepo.demoUrl,
                      customFocus: matchedRepo.customFocus,
                      description: matchedRepo.description,
                      language: matchedRepo.language,
                    }
                  : {
                      owner: action.repoFullName.split("/")[0] || "",
                      repo: action.repoFullName.split("/")[1] || "",
                      fullName: action.repoFullName,
                      defaultBranch: action.branch,
                      mode: action.mode,
                    },
              }),
            });

      const json = (await res.json()) as {
        ok: boolean;
        result?: CommitRunResult;
        results?: CommitRunResult[];
        error?: string;
      };
      const r = json.result ?? json.results?.[0];
      if (!json.ok || !r) {
        notify(r?.commitError ?? json.error ?? "Action failed.", "red");
        return;
      }

      const summary = r.committed
        ? `Pushed ${r.commitSha?.slice(0, 7) ?? "commit"} to ${r.repoFullName}`
        : `Preview generated for ${r.repoFullName} (${r.routerResult.tokensTotal} tok)`;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? { ...m, executedText: summary, executedUrl: r.commitUrl }
            : m,
        ),
      );
      setSessionTokens((t) => t + (r.routerResult.tokensTotal || 0));
      notify(summary, "green");
      await onRefresh();
    } finally {
      setActionBusyId(null);
    }
  }

  const activeModels = snapshot.models.filter((m) => m.available && m.enabled);
  const githubConnected = Boolean(snapshot.settings.githubUsername);

  return (
    <div className="flex h-[calc(100vh-190px)] min-h-[520px] flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#121216]">
      {/* Chat header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#18181d] text-emerald-400">
            <Bot className="h-4 w-4 stroke-[1.5]" />
          </div>
          <div>
            <div className="text-xs font-medium text-zinc-100">GreenPulse Assistant</div>
            <div className="text-[11px] text-zinc-500 tabular-nums">
              {snapshot.repos.length} repos in context · {sessionTokens} tokens this chat
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            aria-label="Choose AI model"
            className="h-8 rounded-md border border-white/10 bg-[#0a0a0c] px-2.5 text-xs text-zinc-200 focus:border-emerald-500/60 focus:outline-none"
          >
            <option value="auto">Auto (Smart Failover)</option>
            {activeModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={startNewChat}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/10 bg-[#18181d] px-2.5 text-xs text-zinc-200 hover:bg-[#222229]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 stroke-[1.5]" />
            New Chat
          </button>
        </div>
      </div>

      {/* Scrollable conversation */}
      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
        {messages.map((m) => {
          const isUser = m.role === "user";
          return (
            <div
              key={m.id}
              className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                  isUser
                    ? "bg-zinc-100 text-zinc-950"
                    : "border border-white/[0.08] bg-[#18181d] text-zinc-100"
                }`}
              >
                {m.content}
              </div>

              {!isUser && m.id !== "welcome" && (
                <div className="mt-1 px-1 text-[10px] text-zinc-500 tabular-nums">
                  {m.zeroTokenLocal ? (
                    <span className="text-emerald-400">Instant · 0 tokens</span>
                  ) : (
                    <span>
                      {m.modelUsed || "groq"} · {m.tokensTotal ?? 0} tokens
                      {m.latencyMs ? ` · ${m.latencyMs}ms` : ""}
                    </span>
                  )}
                </div>
              )}

              {m.proposedAction && (
                <div className="mt-2.5 w-full max-w-sm rounded-xl border border-emerald-500/25 bg-[#0e1511] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium text-zinc-100">
                      {m.proposedAction.type === "random-commit" ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Shuffle className="h-3.5 w-3.5 text-emerald-400" />
                          {m.proposedAction.repoFullName}
                        </span>
                      ) : (
                        m.proposedAction.repoFullName
                      )}
                    </span>
                    <StatusBadge tone="green">{m.proposedAction.mode}</StatusBadge>
                  </div>
                  {m.proposedAction.customNote && (
                    <p className="mt-1 text-xs text-zinc-400">
                      Note: &ldquo;{m.proposedAction.customNote}&rdquo;
                    </p>
                  )}
                  {m.executedText ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-emerald-300">
                      <Check className="h-3.5 w-3.5" />
                      <span>{m.executedText}</span>
                      {m.executedUrl && (
                        <a
                          href={m.executedUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 underline"
                        >
                          GitHub <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => void executeProposed(m.id, m.proposedAction!, true)}
                        disabled={actionBusyId !== null}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-white/15 bg-[#18181d] px-3 text-xs font-medium text-zinc-200 hover:bg-[#222229] disabled:opacity-40"
                      >
                        <Eye className="h-3.5 w-3.5 stroke-[1.5]" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => void executeProposed(m.id, m.proposedAction!, false)}
                        disabled={actionBusyId !== null || !githubConnected}
                        className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                      >
                        <GitCommitHorizontal className="h-3.5 w-3.5 stroke-[1.5]" />
                        {githubConnected ? "Confirm & Push" : "Connect GitHub"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            Thinking…
          </div>
        )}
      </div>

      {/* Quick chips + pinned composer */}
      <div className="border-t border-white/[0.08] bg-[#0e0e11] p-3 sm:p-4">
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => void sendMessage(s)}
              disabled={sending}
              className="rounded-full border border-white/10 bg-[#18181d] px-3 py-1 text-[11px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-40"
            >
              {s}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your repos, commits, or say 'commit random'…"
            className="h-10 flex-1 rounded-full border border-white/10 bg-[#121216] px-4 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send message"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-100 text-zinc-950 transition hover:bg-white disabled:opacity-35"
          >
            <ArrowUp className="h-4 w-4 stroke-[2]" />
          </button>
        </form>
      </div>
    </div>
  );
}
