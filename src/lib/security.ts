import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const SESSION_COOKIE_NAME = "gp_session";

function deriveEncryptionKey(): Buffer {
  const secret =
    process.env.ENCRYPTION_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    "greenpulse-local-dev-ephemeral-key-change-in-prod";
  return crypto.createHash("sha256").update(secret).digest();
}

export function isEncryptionSecretConfigured(): boolean {
  return Boolean(process.env.ENCRYPTION_SECRET && process.env.ENCRYPTION_SECRET.trim().length >= 16);
}

export function isCronSecretConfigured(): boolean {
  return Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.trim().length >= 16);
}

export function isDashboardAuthRequired(): boolean {
  return Boolean(process.env.DASHBOARD_PASSWORD && process.env.DASHBOARD_PASSWORD.trim().length > 0);
}

export function encryptSecret(plaintext: string): string {
  const key = deriveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(payload: string): string | null {
  try {
    const parts = payload.split(".");
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const key = deriveEncryptionKey();
    const iv = Buffer.from(ivB64, "base64url");
    const authTag = Buffer.from(tagB64, "base64url");
    const encrypted = Buffer.from(dataB64, "base64url");
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 8) return "••••";
  const prefix = trimmed.slice(0, 4);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function keyFingerprint(value: string): string {
  return crypto.createHash("sha256").update(value.trim()).digest("hex").slice(0, 12);
}

export function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Perform a dummy compare to keep timing flatter
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyCronRequest(authHeader: string | null): boolean {
  const configured = process.env.CRON_SECRET?.trim();
  if (!configured) {
    // Allow unauthenticated cron trigger only in local dev
    return process.env.NODE_ENV !== "production";
  }
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const provided = authHeader.slice("Bearer ".length).trim();
  return safeCompare(provided, configured);
}

export function createSessionToken(): string {
  const secret = process.env.DASHBOARD_PASSWORD?.trim() ?? "";
  const issuedAt = String(Date.now());
  const sig = crypto
    .createHmac("sha256", deriveEncryptionKey())
    .update(`session:${issuedAt}:${secret}`)
    .digest("base64url");
  return `${issuedAt}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!isDashboardAuthRequired()) return true;
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [issuedAt, providedSig] = parts;
  if (!issuedAt || !providedSig) return false;
  const ts = Number(issuedAt);
  if (!Number.isFinite(ts)) return false;
  // Expire sessions after 7 days
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
  if (Date.now() - ts > maxAgeMs || ts > Date.now() + 60_000) return false;
  const secret = process.env.DASHBOARD_PASSWORD?.trim() ?? "";
  const expectedSig = crypto
    .createHmac("sha256", deriveEncryptionKey())
    .update(`session:${issuedAt}:${secret}`)
    .digest("base64url");
  return safeCompare(providedSig, expectedSig);
}

export function getSessionCookieName(): string {
  return SESSION_COOKIE_NAME;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  // Check IPv4 private / link-local / loopback / metadata ranges
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:")) {
    return true;
  }
  return false;
}

export function validateExternalHttpUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "URL is empty" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only http:// and https:// URLs are allowed" };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { ok: false, error: "Local and private network URLs are blocked" };
  }
  return { ok: true, url: parsed.toString() };
}

export function sanitizeRepoSegment(segment: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(segment) && segment !== "." && segment !== "..";
}

export function sanitizeFilePath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("..")) return false;
  return /^[A-Za-z0-9._/-]+$/.test(path);
}
