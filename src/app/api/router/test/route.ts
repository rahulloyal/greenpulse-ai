import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { runGroqWithFailover } from "@/lib/groq-router";
import { appendActivity, updateState } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const testSchema = z.object({
  prompt: z.string().trim().min(2).max(500).optional(),
  preferredModelId: z.string().optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as unknown;
  const parsed = testSchema.safeParse(body);
  const prompt =
    parsed.success && parsed.data.prompt
      ? parsed.data.prompt
      : "Give one crisp 1-sentence software engineering tip for keeping README files useful.";
  const preferredModelId = parsed.success ? parsed.data.preferredModelId : undefined;

  const result = await runGroqWithFailover({
    systemPrompt: "You are a concise technical assistant. Answer in at most 2 short sentences.",
    userPrompt: prompt,
    preferredModelId,
    maxTokens: 160,
    temperature: 0.6,
  });

  await updateState((state) => {
    appendActivity(state, {
      type: "router-test",
      status: result.ok ? (result.fallbackUsed ? "warning" : "success") : "error",
      repoFullName: null,
      mode: null,
      summary: result.ok
        ? `Router test passed via ${result.modelUsed} (${result.keyMasked}) in ${result.latencyMs}ms after ${result.attempts.length} attempt(s).`
        : `Router test failed: ${result.error ?? "Unknown error"}`,
      commitSha: null,
      commitUrl: null,
      commitMessage: null,
      modelUsed: result.modelUsed || null,
      keyMasked: result.keyMasked || null,
      tokensTotal: result.tokensTotal,
      latencyMs: result.latencyMs,
      fallbackUsed: result.fallbackUsed,
      beforeSnippet: null,
      afterSnippet: result.text || null,
      attempts: result.attempts,
    });
  });

  return NextResponse.json({ ok: result.ok, result }, { status: result.ok ? 200 : 502 });
}
