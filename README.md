# Mewki

A task agenda with an AI assistant, the Mew. Type or speak a task in plain Portuguese and it lands
on the right day; ask the Mew to plan, move or break down your week, and confirm what she proposes.

- **Web:** [mewki.mxrqz.com](https://mewki.mxrqz.com)
- **Android:** the APK on the [latest release](https://github.com/mxrqz/Dailify/releases/latest)

## Features

- **Agenda** by day and month, recurring tasks, undated tasks and reminders (Web Push and Android
  alarms).
- **The Mew**: a chat that reads your agenda and proposes changes behind a confirm box.
- **Natural-language capture**: type or speak "dentist friday 3pm" and the parser fills in the
  date, time and recurrence. Mewki can also be Android's default digital assistant.
- **Integrations**: Google Calendar (two-way sync) and Slack (the Mew reads and sends on request).
- **MCP server** at `https://api.mewki.mxrqz.com/mcp`: connect Claude, ChatGPT or Gemini to your
  agenda over OAuth.
- **Offline first**: writes queue locally and sync when the connection returns.
- **Plans**: Free, Pro and Max, billed with Stripe; the only quota is AI credits.

## Stack

| Part   | Path              | Tech                                                                      |
| ------ | ----------------- | ------------------------------------------------------------------------- |
| Web    | `apps/web`        | React 18, Vite, Tailwind 4, Motion; shipped as a Tauri 2 Android app      |
| API    | `apps/server`     | Hono on Cloudflare Workers, D1 (SQLite), Better Auth, OpenAI, Stripe      |
| Shared | `packages/shared` | The TypeScript model both apps compile: types, quotas, recurrence, parser |

A bun workspace. The web and the API never import each other; anything both need lives in
`packages/shared`.

## Getting started

Requirements: [bun](https://bun.sh) 1.3.9+. For the Android app, also Rust, the Android SDK and
NDK (see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)).

```bash
bun install
cp apps/web/.env.example apps/web/.env
cp apps/server/.env.example apps/server/.env
bun run seed    # local D1 with a dev account and sample tasks
bun run dev     # API on :8787 + web on https://localhost:1420
```

Each `.env.example` lists the keys it needs. Only `VITE_*` variables reach the web bundle, so
secrets go in `apps/server/.env`.

## Scripts

| Command                | What it does                                              |
| ---------------------- | --------------------------------------------------------- |
| `bun run dev`          | API (wrangler, local migrations first) and web together   |
| `bun run dev:frontend` | Web only                                                  |
| `bun run dev:api`      | API only                                                  |
| `bun run seed`         | Apply local migrations and seed a dev account             |
| `bun run build`        | Type-check and build the web into `apps/web/dist`         |
| `bun run test`         | Vitest in every package                                   |
| `bun run check`        | Format check, lint, typecheck and tests in every package  |
| `bun run android`      | Run the Android app on a connected device (in `apps/web`) |

## Deploy

Pushing to `main` deploys both Workers through Cloudflare Workers Builds, D1 migrations included:
the web on `dailify` (static assets with SPA fallback) and the API on `dailify-server`. GitHub
Actions runs `bun run check` on pushes and pull requests, and builds the signed Android APK when a
`v*` tag is pushed.

Some package, database and storage names still say "dailify", the product's former name. They
are persisted names, so they stay.
