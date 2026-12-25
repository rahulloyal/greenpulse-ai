import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { syncGroqModelsLive } from "@/lib/groq-router";
import { updateState } from "@/lib/store";

export const dynamic = "force-dynamic";

const patchModelSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  direction: z.enum(["up", "down"]).optional(),
  resetCooldown: z.boolean().optional(),
});

export async function POST(): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const res = await syncGroqModelsLive();
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: 502 });
  }
  return NextResponse.json(res);
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = patchModelSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid model update payload" }, { status: 400 });
  }
  const { id, enabled, direction, resetCooldown } = parsed.data;

  const models = await updateState((state) => {
    const sorted = [...state.models].sort((a, b) => a.priority - b.priority);
    const idx = sorted.findIndex((m) => m.id === id);
    if (idx === -1) return null;
    const target = sorted[idx]!;
    if (enabled !== undefined) target.enabled = enabled;
    if (resetCooldown) {
      target.cooldownUntil = null;
      target.available = true;
      target.lastError = null;
      for (const pairKey of Object.keys(state.pairCooldowns)) {
        if (pairKey.endsWith(`::${id}`)) {
          delete state.pairCooldowns[pairKey];
        }
      }
    }
    if (direction === "up" && idx > 0) {
      const prev = sorted[idx - 1]!;
      const tmp = prev.priority;
      prev.priority = target.priority;
      target.priority = tmp;
    } else if (direction === "down" && idx < sorted.length - 1) {
      const next = sorted[idx + 1]!;
      const tmp = next.priority;
      next.priority = target.priority;
      target.priority = tmp;
    }
    const normalized = [...state.models].sort((a, b) => a.priority - b.priority);
    normalized.forEach((m, i) => {
      m.priority = i + 1;
    });
    state.models = normalized;
    return normalized;
  });

  if (!models) {
    return NextResponse.json({ ok: false, error: "Model not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, models });
}
