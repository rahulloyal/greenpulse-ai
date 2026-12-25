import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { runCommandChat } from "@/lib/chat-engine";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const chatSchema = z.object({
  message: z.string().trim().min(1).max(600),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(1000),
      }),
    )
    .max(20)
    .default([]),
  modelId: z.string().max(120).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = chatSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid chat request" },
      { status: 400 },
    );
  }

  const result = await runCommandChat(parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
