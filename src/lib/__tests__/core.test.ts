import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  maskSecret,
  safeCompare,
  sanitizeFilePath,
  sanitizeRepoSegment,
  validateExternalHttpUrl,
} from "../security";
import { applyMarkerBlock, buildCommitMessage, MARKER_END, MARKER_START } from "../github-engine";
import { parseRetryAfterSeconds, runGroqWithFailover } from "../groq-router";
import { createDefaultState, saveState } from "../store";

describe("Security utilities", () => {
  it("encrypts and decrypts secrets round-trip and rejects tampering", () => {
    const sample = "gsk_test_secret_value_123456";
    const cipher = encryptSecret(sample);
    expect(cipher).not.toContain(sample);
    expect(decryptSecret(cipher)).toBe(sample);
    const tampered = `${cipher.slice(0, -2)}AA`;
    expect(decryptSecret(tampered)).toBeNull();
  });

  it("masks secrets without revealing the middle", () => {
    expect(maskSecret("gsk_abcdefghijklmnop")).toBe("gsk_••••mnop");
    expect(maskSecret("short")).toBe("••••");
  });

  it("compares strings safely", () => {
    expect(safeCompare("abc123", "abc123")).toBe(true);
    expect(safeCompare("abc123", "abc124")).toBe(false);
    expect(safeCompare("short", "muchlonger")).toBe(false);
  });

  it("blocks SSRF private/local/non-http URLs and allows public https", () => {
    expect(validateExternalHttpUrl("https://vercel.com").ok).toBe(true);
    expect(validateExternalHttpUrl("http://localhost:3000").ok).toBe(false);
    expect(validateExternalHttpUrl("http://127.0.0.1/admin").ok).toBe(false);
    expect(validateExternalHttpUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateExternalHttpUrl("http://192.168.1.1").ok).toBe(false);
    expect(validateExternalHttpUrl("file:///etc/passwd").ok).toBe(false);
  });

  it("blocks path traversal in repo segments and file paths", () => {
    expect(sanitizeRepoSegment("my-repo_1.0")).toBe(true);
    expect(sanitizeRepoSegment("../evil")).toBe(false);
    expect(sanitizeFilePath("README.md")).toBe(true);
    expect(sanitizeFilePath("docs/README.md")).toBe(true);
    expect(sanitizeFilePath("../secret")).toBe(false);
    expect(sanitizeFilePath("/etc/passwd")).toBe(false);
  });
});

describe("GitHub README marker patching", () => {
  it("appends marker block cleanly without modifying existing README text", () => {
    const initial = "# My Project\n\nExisting description.\n";
    const result = applyMarkerBlock(initial, "### Project Pulse\n\n- Online");
    expect(result.changed).toBe(true);
    expect(result.beforeBlock).toBeNull();
    expect(result.nextContent).toContain("# My Project\n\nExisting description.");
    expect(result.nextContent).toContain(MARKER_START);
    expect(result.nextContent).toContain(MARKER_END);
  });

  it("replaces only content between markers and preserves surrounding sections", () => {
    const initial = `# Top\n${MARKER_START}\nold text\n${MARKER_END}\n## Bottom\n`;
    const result = applyMarkerBlock(initial, "new text");
    expect(result.changed).toBe(true);
    expect(result.nextContent).toBe(`# Top\n${MARKER_START}\nnew text\n${MARKER_END}\n## Bottom\n`);
  });

  it("reports unchanged when new block matches existing block", () => {
    const initial = `# Top\n${MARKER_START}\nsame\n${MARKER_END}\n`;
    const result = applyMarkerBlock(initial, "same");
    expect(result.changed).toBe(false);
  });

  it("appends [skip ci] when enabled", () => {
    expect(buildCommitMessage("health-digest", "app", true)).toContain("[skip ci]");
    expect(buildCommitMessage("health-digest", "app", false)).not.toContain("[skip ci]");
  });
});

describe("Groq multi-key & multi-model failover router", () => {
  const originalEnv = process.env.GROQ_API_KEYS;
  const originalVercel = process.env.VERCEL;

  beforeEach(async () => {
    process.env.VERCEL = "1"; // isolate tests in memory, never touch local .data file!
    process.env.GROQ_API_KEYS = "gsk_testkey_one_1111,gsk_testkey_two_2222";
    const fresh = createDefaultState();
    await saveState(fresh);
  });

  afterEach(() => {
    process.env.GROQ_API_KEYS = originalEnv;
    process.env.VERCEL = originalVercel;
    vi.restoreAllMocks();
  });

  it("parses retry-after and rate-limit reset headers", () => {
    const h1 = new Headers({ "retry-after": "12" });
    expect(parseRetryAfterSeconds(h1)).toBe(12);
    const h2 = new Headers({ "x-ratelimit-reset-requests": "1m15s" });
    expect(parseRetryAfterSeconds(h2)).toBe(75);
  });

  it("rotates to next key on 429 and succeeds seamlessly", async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({ error: { message: "Rate limit reached" } }),
          { status: 429, headers: { "retry-after": "30" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Healthy failover response!" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        {
          status: 200,
          headers: {
            "x-ratelimit-remaining-requests": "9",
            "x-ratelimit-limit-requests": "10",
          },
        },
      );
    };

    const res = await runGroqWithFailover(
      { systemPrompt: "sys", userPrompt: "hi" },
      mockFetch,
    );
    expect(res.ok).toBe(true);
    expect(res.text).toBe("Healthy failover response!");
    expect(res.fallbackUsed).toBe(true);
    expect(res.attempts).toHaveLength(2);
    expect(res.attempts[0]?.status).toBe("rate_limited");
    expect(res.attempts[1]?.status).toBe("success");
    expect(res.attempts[0]?.keyMasked).not.toBe(res.attempts[1]?.keyMasked);
  });

  it("quarantines 401 key and steps down model on 404", async () => {
    const seenModels: string[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      const body = JSON.parse(String(init?.body ?? "{}")) as { model: string };
      seenModels.push(body.model);
      if (auth.includes("1111")) {
        return new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
          status: 401,
        });
      }
      if (body.model === "openai/gpt-oss-120b") {
        return new Response(JSON.stringify({ error: { message: "Model decommissioned" } }), {
          status: 404,
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Recovered on fallback model!" } }],
          usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
        }),
        { status: 200 },
      );
    };

    const res = await runGroqWithFailover(
      { systemPrompt: "sys", userPrompt: "hi" },
      mockFetch,
    );
    expect(res.ok).toBe(true);
    expect(res.modelUsed).toBe("qwen/qwen3.8-27b");
    expect(res.attempts.some((a) => a.status === "invalid_key")).toBe(true);
    expect(res.attempts.some((a) => a.status === "model_unavailable")).toBe(true);
    expect(seenModels).toContain("qwen/qwen3.8-27b");
  });

  it("falls back to template text when every attempt fails", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Overloaded" } }), { status: 429 });

    const res = await runGroqWithFailover(
      {
        systemPrompt: "sys",
        userPrompt: "hi",
        fallbackText: "### Project Pulse\n\n- Fallback OK",
        maxAttempts: 3,
      },
      mockFetch,
    );
    expect(res.ok).toBe(true);
    expect(res.fallbackUsed).toBe(true);
    expect(res.modelUsed).toBe("template-fallback");
    expect(res.text).toContain("Fallback OK");
  });
});
