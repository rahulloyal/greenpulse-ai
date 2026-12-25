import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { maskSecret } from "@/lib/security";
import { loadState, resolveAllGroqKeys } from "@/lib/store";

export const dynamic = "force-dynamic";

const verifySchema = z.object({
  apiKey: z.string().trim().min(10).max(256).optional(),
  keyId: z.string().trim().min(1).max(80).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Provide apiKey or keyId." }, { status: 400 });
  }

  let candidateKey = parsed.data.apiKey ?? "";
  if (!candidateKey && parsed.data.keyId) {
    const state = await loadState();
    const found = resolveAllGroqKeys(state).find((k) => k.id === parsed.data.keyId);
    if (!found) {
      return NextResponse.json({ ok: false, error: "Stored key not found." }, { status: 404 });
    }
    candidateKey = found.apiKey;
  }

  if (!candidateKey.startsWith("gsk_")) {
    return NextResponse.json(
      { ok: false, valid: false, error: "Groq API keys must start with gsk_." },
      { status: 400 },
    );
  }

  const start = Date.now();
  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${candidateKey}` },
      cache: "no-store",
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return NextResponse.json({
        ok: true,
        valid: false,
        masked: maskSecret(candidateKey),
        httpStatus: res.status,
        latencyMs,
        error: `Groq rejected this key (HTTP ${res.status}).`,
      });
    }
    const json = (await res.json()) as { data?: Array<{ id: string }> };
    return NextResponse.json({
      ok: true,
      valid: true,
      masked: maskSecret(candidateKey),
      httpStatus: 200,
      modelCount: json.data?.length ?? 0,
      latencyMs,
    });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      valid: false,
      masked: maskSecret(candidateKey),
      error: err instanceof Error ? err.message : "Network error while verifying key.",
    });
  }
}
