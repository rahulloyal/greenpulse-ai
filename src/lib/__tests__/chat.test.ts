import { beforeEach, describe, expect, it } from "vitest";
import {
  extractActionProposal,
  trimChatMemory,
  tryLocalZeroTokenCommand,
} from "../chat-engine";
import { ensureDailyCommitPlan, pickRandomEligibleRepos, createDefaultState, saveState } from "../store";

describe("Token-optimized AI Command Chat", () => {
  beforeEach(async () => {
    process.env.VERCEL = "1";
    const s = createDefaultState();
    s.repos.push({
      id: "repo-1",
      owner: "octocat",
      repo: "demo-app",
      fullName: "octocat/demo-app",
      defaultBranch: "main",
      readmePath: "README.md",
      mode: "health-digest",
      enabled: true,
      isPrivate: false,
      isFork: false,
      demoUrl: "",
      customFocus: "",
      description: "",
      language: "TypeScript",
      lastUpdatedAt: null,
      lastCommitSha: null,
      lastCommitUrl: null,
      lastDemoStatus: null,
      lastDemoLatencyMs: null,
      totalCommits: 0,
    });
    await saveState(s);
  });

  it("trims conversation memory to compact 6-message window", () => {
    const longHistory = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content: `msg-${i} `.repeat(80),
    }));
    const trimmed = trimChatMemory(longHistory);
    expect(trimmed).toHaveLength(6);
    expect(trimmed[0]?.content.length).toBeLessThanOrEqual(320);
    expect(trimmed[5]?.content.startsWith("msg-11")).toBe(true);
  });

  it("handles routine commands locally at zero Groq tokens", async () => {
    const state = createDefaultState();
    const help = await tryLocalZeroTokenCommand("help", state);
    expect(help?.zeroTokenLocal).toBe(true);
    expect(help?.tokensTotal).toBe(0);

    const status = await tryLocalZeroTokenCommand("status", state);
    expect(status?.zeroTokenLocal).toBe(true);
    expect(status?.tokensTotal).toBe(0);
    expect(status?.reply).toContain("Automation:");

    const aiNeeded = await tryLocalZeroTokenCommand("commit a tip to demo-app", state);
    expect(aiNeeded).toBeNull();
  });

  it("extracts validated action proposals matching connected repos", () => {
    const state = createDefaultState();
    state.repos.push({
      id: "repo-1",
      owner: "octocat",
      repo: "demo-app",
      fullName: "octocat/demo-app",
      defaultBranch: "main",
      readmePath: "README.md",
      mode: "health-digest",
      enabled: true,
      isPrivate: false,
      isFork: false,
      demoUrl: "",
      customFocus: "",
      description: "",
      language: "TypeScript",
      lastUpdatedAt: null,
      lastCommitSha: null,
      lastCommitUrl: null,
      lastDemoStatus: null,
      lastDemoLatencyMs: null,
      totalCommits: 0,
    });
    const out = extractActionProposal(
      'Ready to push a tip. [[ACTION:{"type":"commit","repo":"demo-app","mode":"til-insight","note":"Keep PRs small"}]]',
      state.repos,
    );
    expect(out.cleanReply).toBe("Ready to push a tip.");
    expect(out.proposedAction?.repoId).toBe("repo-1");
    expect(out.proposedAction?.mode).toBe("til-insight");
    expect(out.proposedAction?.customNote).toBe("Keep PRs small");

    const rand = extractActionProposal(
      'Sure! [[ACTION:{"type":"random-commit"}]]',
      state.repos,
    );
    expect(rand.proposedAction?.type).toBe("random-commit");

    const unknownRepo = extractActionProposal(
      'Test [[ACTION:{"type":"commit","repo":"unknown/repo"}]]',
      state.repos,
    );
    expect(unknownRepo.proposedAction).toBeNull();
  });

  it("generates randomized daily commit plans within min..max and working hours", () => {
    const s = createDefaultState();
    s.settings.minCommitsPerDay = 1;
    s.settings.maxCommitsPerDay = 3;
    s.settings.workingHourStart = 9;
    s.settings.workingHourEnd = 22;
    const plan = ensureDailyCommitPlan(s, "2026-12-25");
    expect(plan.targetCommits).toBeGreaterThanOrEqual(1);
    expect(plan.targetCommits).toBeLessThanOrEqual(3);
    expect(plan.plannedHours).toHaveLength(plan.targetCommits);
    for (const h of plan.plannedHours) {
      expect(h).toBeGreaterThanOrEqual(9);
      expect(h).toBeLessThanOrEqual(22);
    }

    s.repos.push(
      {
        id: "r1",
        owner: "u",
        repo: "a",
        fullName: "u/a",
        defaultBranch: "main",
        readmePath: "README.md",
        mode: "health-digest",
        enabled: true,
        isPrivate: false,
        isFork: false,
        demoUrl: "",
        customFocus: "",
        description: "",
        language: "TS",
        lastUpdatedAt: null,
        lastCommitSha: null,
        lastCommitUrl: null,
        lastDemoStatus: null,
        lastDemoLatencyMs: null,
        totalCommits: 0,
      },
      {
        id: "r2",
        owner: "u",
        repo: "b",
        fullName: "u/b",
        defaultBranch: "main",
        readmePath: "README.md",
        mode: "til-insight",
        enabled: true,
        isPrivate: false,
        isFork: false,
        demoUrl: "",
        customFocus: "",
        description: "",
        language: "JS",
        lastUpdatedAt: null,
        lastCommitSha: null,
        lastCommitUrl: null,
        lastDemoStatus: null,
        lastDemoLatencyMs: null,
        totalCommits: 0,
      },
    );
    const picks = pickRandomEligibleRepos(s, 2);
    expect(picks).toHaveLength(2);
    expect(new Set(picks.map((r) => r.id)).size).toBe(2);
  });
});
