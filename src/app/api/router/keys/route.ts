import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth-guard";
import { encryptSecret, keyFingerprint, maskSecret } from "@/lib/security";
import { getOrInitKeyState, getPublicGroqKeys, updateState } from "@/lib/store";

export const dynamic = "force-dynamic";

const addKeySchema = z.object({
  apiKey: z.string().trim().min(12).max(256),
  label: z.string().trim().min(1).max(60).optional(),
});

const patchKeySchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  resetHealth: z.boolean().optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = addKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Provide a valid Groq API key." }, { status: 400 });
  }
  const { apiKey, label } = parsed.data;
  if (!apiKey.startsWith("gsk_")) {
    return NextResponse.json(
      { ok: false, error: "Groq API keys typically start with gsk_." },
      { status: 400 },
    );
  }
  const id = `ui_${keyFingerprint(apiKey)}`;
  const masked = maskSecret(apiKey);
  const encryptedKey = encryptSecret(apiKey);

  const result = await updateState((state) => {
    if (state.customGroqKeys.some((k) => k.id === id)) {
      return { duplicate: true as const, keys: getPublicGroqKeys(state) };
    }
    state.customGroqKeys.push({
      id,
      label: label || `Groq UI Key ${state.customGroqKeys.length + 1}`,
      encryptedKey,
      masked,
      enabled: true,
    });
    const rt = getOrInitKeyState(state, id);
    rt.enabled = true;
    rt.status = "healthy";
    return { duplicate: false as const, keys: getPublicGroqKeys(state) };
  });

  if (result.duplicate) {
    return NextResponse.json({ ok: false, error: "This key is already stored." }, { status: 409 });
  }
  return NextResponse.json({ ok: true, keys: result.keys }, { status: 201 });
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = patchKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid key update payload." }, { status: 400 });
  }
  const { id, enabled, resetHealth } = parsed.data;

  const keys = await updateState((state) => {
    const rt = getOrInitKeyState(state, id);
    if (enabled !== undefined) {
      rt.enabled = enabled;
      const custom = state.customGroqKeys.find((k) => k.id === id);
      if (custom) custom.enabled = enabled;
    }
    if (resetHealth) {
      rt.status = "healthy";
      rt.cooldownUntil = null;
      rt.lastError = null;
      for (const pairKey of Object.keys(state.pairCooldowns)) {
        if (pairKey.startsWith(`${id}::`)) {
          delete state.pairCooldowns[pairKey];
        }
      }
    }
    return getPublicGroqKeys(state);
  });

  return NextResponse.json({ ok: true, keys });
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const denied = await requireDashboardSession();
  if (denied) return denied;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ ok: false, error: "Missing key id" }, { status: 400 });
  }

  const out = await updateState((state) => {
    const idx = state.customGroqKeys.findIndex((k) => k.id === id);
    if (idx === -1) return { found: false, keys: getPublicGroqKeys(state) };
    state.customGroqKeys.splice(idx, 1);
    delete state.keyStates[id];
    for (const pairKey of Object.keys(state.pairCooldowns)) {
      if (pairKey.startsWith(`${id}::`)) {
        delete state.pairCooldowns[pairKey];
      }
    }
    return { found: true, keys: getPublicGroqKeys(state) };
  });

  if (!out.found) {
    return NextResponse.json(
      { ok: false, error: "Only UI-added keys can be deleted. Edit GROQ_API_KEYS in env to remove env keys." },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true, keys: out.keys });
}
