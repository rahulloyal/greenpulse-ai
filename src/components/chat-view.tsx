"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ExternalLink,
  Eye,
  GitCommitHorizontal,
  MessageSquarePlus,
  Send,
  Terminal,
} from "lucide-react";
import type {
  ChatHistoryMessage,
  ChatProposedAction,
  ChatResponsePayload,
  CommitRunResult,
  GroqModelConfig,
} from "@/lib/types";
import { Panel, StatusBadge } from "./ui-primitives";

interface UiMessage extends ChatHistoryMessage {
  id: string;
  zeroTokenLocal?: boolean;
  modelUsed?: string;
  tokensTotal?: number;
  latencyMs?: number;
  proposedAction?: ChatProposedAction | null;
  executedSummary?: string;
}

const QUICK_COMMANDS = ["status", "repos", "history", "help", "sync models"];

function makeWelcomeMessage(): UiMessage {
  return {
    id: "welcome",
    role: "assistant",
    content:
      "Ready. Use zero-token commands (`status`, `repos`, `history`, `pause`, `resume`) or ask me to preview/commit a README update.",
    zeroTokenLocal: true,
    modelUsed: "local-router",
    tokensTotal: 0,
  };
}

export function ChatView({
  models,
  githubConnected,
  onRefresh,
  notify,
}: {
  models: GroqModelConfig[];
  githubConnected: boolean;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: "green" | "red" | "blue") => void;
}) {
  const [messages, setMessages] = useState<UiMessage[]>([makeWelcomeMessage()]);
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState("auto");
  const [sending, setSending] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [sessionTokens, setSessionTokens] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const msgCounterRef = useRef(0);

  function nextMsgId(prefix: string): string {
    msgCounterRef.current += 1;
    return `${prefix}-${msgCounterRef.current}`;
  }

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  function startNewChat() {
    setMessages([makeWelcomeMessage()]);
    setSessionTokens(0);
    setInput("");
    notify("Started a fresh conversation.", "blue");
  }

  async function sendMessage(rawText?: string) {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const userMsg: UiMessage = {
      id: nextMsgId("u"),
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
        }),
      });
      const json = (await res.json()) as ChatResponsePayload & { error?: string };
      setSessionTokens((t) => t + (json.tokensTotal || 0));

      const botMsg: UiMessage = {
        id: nextMsgId("a"),
        role: "assistant",
        content: json.reply || json.error || "Unable to respond.",
        zeroTokenLocal: json.zeroTokenLocal,
        modelUsed: json.modelUsed,
        tokensTotal: json.tokensTotal,
        latencyMs: json.latencyMs,
        proposedAction: json.proposedAction,
      };
      setMessages((prev) => [...prev, botMsg]);
      await onRefresh();
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: nextMsgId("e"),
          role: "assistant",
          content: "Network error reaching /api/chat.",
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function executeProposed(msgId: string, action: ChatProposedAction, dryRun: boolean) {
    setActionBusyId(`${msgId}-${dryRun ? "dry" : "commit"}`);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(action.repoId)}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dryRun,
          customNote: action.customNote || undefined,
          preferredModelId: selectedModel !== "auto" ? selectedModel : undefined,
        }),
      });
      const json = (await res.json()) as { ok: boolean; result?: CommitRunResult; error?: string };
      if (!json.ok || !json.result) {
        notify(json.result?.commitError ?? json.error ?? "Action failed.", "red");
        return;
      }
      const r = json.result;
      const summary = r.committed
        ? `Committed ${r.commitSha?.slice(0, 7) ?? ""} to ${r.repoFullName}.`
        : `Preview ready for ${r.repoFullName} (${r.routerResult.modelUsed}, ${r.routerResult.tokensTotal} tok).`;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                executedSummary: r.commitUrl ? `${summary}::${r.commitUrl}` : summary,
              }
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

  const activeModels = models.filter((m) => m.available && m.enabled);

  return (
    <Panel
      title="AI Command Chat"
      subtitle="Token-optimized assistant with 6-message rolling memory and zero-token local commands."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
            {sessionTokens} tok used
          </span>
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            aria-label="Select Groq model"
            className="h-8 rounded-md border border-white/10 bg-[#18181d] px-2.5 text-xs text-zinc-200 focus:border-emerald-500/60 focus:outline-none"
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
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/10 bg-[#18181d] px-3 text-xs font-medium text-zinc-200 transition hover:bg-[#222229]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 stroke-[1.5]" />
            New Chat
          </button>
        </div>
      }
      className="flex flex-col"
    >
      <div className="space-y-4">
        {/* Zero-token quick chips */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
            <Terminal className="h-3 w-3 stroke-[1.5]" /> 0-token shortcuts:
          </span>
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => void sendMessage(cmd)}
              disabled={sending}
              className="rounded border border-white/10 bg-[#18181d] px-2 py-0.5 font-mono text-[11px] text-zinc-300 transition hover:border-white/20 hover:text-white disabled:opacity-40"
            >
              {cmd}
            </button>
          ))}
        </div>

        {/* Message thread */}
        <div
          ref={scrollRef}
          className="h-[420px] space-y-3 overflow-y-auto rounded-lg border border-white/[0.08] bg-[#0a0a0c] p-4"
        >
          {messages.map((m) => {
            const isUser = m.role === "user";
            const execParts = m.executedSummary?.split("::");
            const execText = execParts?.[0];
            const execUrl = execParts?.[1];

            return (
              <div
                key={m.id}
                className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? "border-white/15 bg-[#1f1f25] text-zinc-100"
                      : "border-white/[0.08] bg-[#121216] text-zinc-200"
                  }`}
                >
                  {m.content}
                </div>

                {!isUser && (m.modelUsed || m.tokensTotal !== undefined) && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-zinc-500 tabular-nums">
                    {m.zeroTokenLocal ? (
                      <span className="text-emerald-400">0 tokens · local</span>
                    ) : (
                      <span>
                        {m.modelUsed || "groq"} · {m.tokensTotal ?? 0} tok
                        {m.latencyMs ? ` · ${m.latencyMs}ms` : ""}
                      </span>
                    )}
                  </div>
                )}

                {m.proposedAction && (
                  <div className="mt-2 w-full max-w-md rounded-lg border border-emerald-500/25 bg-[#0f1612] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-zinc-100">
                        {m.proposedAction.repoFullName}
                      </span>
                      <StatusBadge tone="green">{m.proposedAction.mode}</StatusBadge>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">
                      Branch: <code className="text-zinc-200">{m.proposedAction.branch}</code>
                      {m.proposedAction.customNote
                        ? ` · Note: "${m.proposedAction.customNote}"`
                        : ""}
                    </p>
                    {execText ? (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-emerald-300">
                        <Check className="h-3.5 w-3.5" />
                        <span>{execText}</span>
                        {execUrl && (
                          <a
                            href={execUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 underline"
                          >
                            View <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    ) : (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void executeProposed(m.id, m.proposedAction!, true)}
                          disabled={actionBusyId !== null}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/15 bg-[#18181d] px-3 text-xs font-medium text-zinc-200 hover:bg-[#222229] disabled:opacity-40"
                        >
                          <Eye className="h-3.5 w-3.5 stroke-[1.5]" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => void executeProposed(m.id, m.proposedAction!, false)}
                          disabled={actionBusyId !== null || !githubConnected}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
                        >
                          <GitCommitHorizontal className="h-3.5 w-3.5 stroke-[1.5]" />
                          {githubConnected ? "Confirm & Push" : "Connect GitHub first"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {sending && (
            <div className="text-xs text-zinc-500">Thinking…</div>
          )}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Try "status" or "commit a short TypeScript tip to my-repo"...'
            className="h-10 flex-1 rounded-lg border border-white/10 bg-[#0a0a0c] px-3.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5 stroke-[1.5]" />
            Send
          </button>
        </form>
      </div>
    </Panel>
  );
}
