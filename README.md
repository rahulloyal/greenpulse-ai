# GreenPulse AI

<p align="center">
  <img src="src/app/icon.svg" alt="GreenPulse AI Icon" width="64" height="64" />
</p>

<p align="center">
  <strong>Open-source GitHub README Studio with token-optimized AI commands and multi-key Groq failover.</strong>
</p>

<p align="center">
  <a href="https://nextjs.org"><img src="https://img.shields.io/badge/Next.js-16-0a0a0c?style=flat-square&logo=nextdotjs" alt="Next.js 16" /></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-5-0a0a0c?style=flat-square&logo=typescript" alt="TypeScript" /></a>
  <a href="https://groq.com"><img src="https://img.shields.io/badge/Groq-Multi--Key_Failover-22c55e?style=flat-square" alt="Groq Failover" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-zinc?style=flat-square" alt="MIT License" /></a>
</p>

GreenPulse AI is a self-hostable cloud dashboard built for **free Vercel deployment**. Instead of spamming meaningless empty commits, it maintains a clean, auto-managed marker section inside your GitHub README files with genuinely useful project health snapshots, live deployment uptime checks, engineering notes, and maintenance digests — all powered by a resilient multi-key, multi-model Groq router.

---

## Features

- **Token-Optimized AI Command Chat**
  - Handles routine commands (`status`, `repos`, `history`, `help`, `pause`, `resume`, `sync models`) locally at **0 Groq tokens**.
  - Keeps a compact **6-message rolling memory window** and terse output caps to keep token usage minimal.
  - Supports **Auto (Smart Failover)** or explicit model selection (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-20b`, `allam-2-7b`).
  - Asks clarifying questions when needed and renders an inline **Preview / Confirm & Push** card before modifying any repository.
- **Multi-Key & Multi-Model Groq Failover Router**
  - Round-robins across healthy API keys and steps down priority-ordered models when hitting `429` rate limits, `401`/`403` invalid keys, or `404` deprecated models.
  - Respects `retry-after` and `x-ratelimit-reset-*` headers and falls back to a clean deterministic template if every combination is cooling down.
  - Live model discovery via **Sync Live Models** keeps your chain aligned with active Groq models.
- **Bring Your Own Keys (BYOK) in Settings**
  - Any user cloning or self-hosting can add, label, **verify live**, pause, or remove multiple Groq API keys directly inside **Settings** or **AI Router**.
  - Keys are encrypted server-side using **AES-256-GCM** and **never** returned in plaintext to the browser.
- **Safe Marker-Block README Engine**
  - Edits only between `<!-- GREENPULSE:START -->
### Project Pulse

Open‑source AI command studio built with TypeScript. Offers token‑optimized chat, multi‑key Groq failover for resilience, and one‑click free Vercel deployment. Designed for maintainable, clear, and reliable code—strict typing, modular architecture, extensive linting, and CI checks. Try the live demo: https://greenpulse-ai-omega.vercel.app/. Contributions welcome; see `CONTRIBUTING.md` for guidelines.

*Generated on 2027‑01‑01*
<!-- GREENPULSE:END -->` — never overwrites your existing README.
  - Fetches verified/noreply GitHub commit emails so commits properly count on your contribution graph.
  - Skips forks, pings optional live demo URLs (with SSRF protection), supports **Dry-Run Previews**, and appends `[skip ci]` to avoid unnecessary rebuilds.
- **Vercel Hobby Ready**
  - Includes `vercel.json` with a daily cron schedule (`0 9 * * *` UTC) targeting `/api/cron/run`.
  - Dual-mode persistence: local JSON store (`.data/greenpulse-state.json`) in dev, **Upstash Redis REST** automatically in production when configured.

---

## Tech Stack

- **Framework:** Next.js 16 (App Router, Turbopack)
- **Language:** TypeScript 5 (strict mode)
- **Styling:** Tailwind CSS v4 (matte graphite + single emerald accent)
- **Charts & Icons:** Recharts, Lucide React
- **Validation & Testing:** Zod, Vitest
- **APIs:** Groq Cloud REST API, GitHub REST API, optional Upstash Redis REST

---

## Quick Start (Local)

```bash
git clone https://github.com/rahulloyal/greenpulse-ai.git
cd greenpulse-ai
npm install
cp .env.example .env.local
```

Fill in `.env.local` (never commit it):

```env
GROQ_API_KEYS=gsk_your_key_1,gsk_your_key_2
CRON_SECRET=<32-byte-random-hex>
ENCRYPTION_SECRET=<32-byte-random-hex>
DASHBOARD_PASSWORD=<optional-login-password>
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
```

Start the dev server:

```bash
npm run dev
```

Open `http://localhost:3000`.

### Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start local development server |
| `npm run typecheck` | Run strict TypeScript check (`tsc --noEmit`) |
| `npm run lint` | Run ESLint |
| `npm test` | Run Vitest unit & security tests |
| `npm run build` | Build for production |

---

## Deploy on Free Vercel

1. Fork or clone this repository to your own GitHub account.
2. Import the repository into [Vercel](https://vercel.com) (Hobby plan is free).
3. Add the environment variables from `.env.example` in **Project Settings → Environment Variables**:
   - `GROQ_API_KEYS` (optional if you prefer adding keys in the Settings UI)
   - `CRON_SECRET` (required to secure `/api/cron/run`)
   - `ENCRYPTION_SECRET` (required for encrypting tokens saved in the UI)
   - `DASHBOARD_PASSWORD` *(strongly recommended when deployed publicly)*
   - `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` *(recommended so settings/logs persist across serverless cold starts)*
4. Deploy! `vercel.json` configures the daily cron trigger automatically.
5. Open your live URL → **Settings** → verify/add your Groq keys and connect a **Fine-Grained GitHub PAT** (`Contents: Read & Write` on selected repos only).
6. For private repos, enable **Include private contributions** on your GitHub profile settings.

---

## Security Model

- No API keys or GitHub tokens are hardcoded in source code or committed to Git.
- Secrets saved in the dashboard are encrypted at rest with **AES-256-GCM** using `ENCRYPTION_SECRET`.
- API responses mask all secrets (`gsk_••••xxxx`, `ghp_••••xxxx`) and never return raw values.
- `/api/cron/run` requires a matching `Authorization: Bearer $CRON_SECRET` header using timing-safe comparison.
- Optional `DASHBOARD_PASSWORD` gates the entire dashboard and API routes with an `HttpOnly` HMAC-signed cookie.
- Live demo URL pings validate protocols (`http`/`https` only) and block localhost/private/metadata IP ranges against SSRF.

---

## Credits

- **UI Craft Principles:** Inspired by **[unslop](https://github.com/heydamir/unslop)** by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — applied to keep the chrome quiet on a matte graphite 4px grid while letting the emerald contribution heatmap and live traces carry the visual focus.
- **Inference & Hosting:** [Groq](https://groq.com), [Next.js](https://nextjs.org), [Vercel](https://vercel.com), [Upstash](https://upstash.com).

---

## License

Licensed under the [MIT License](LICENSE). Anyone is free to download, fork, modify, and self-host this project with their own API keys.
