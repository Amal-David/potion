# Quillflare

Quillflare is a self-owned writing and knowledge workspace. It is designed for one owner who wants a small, durable place to draft structured pages and publish selected pages without a separate SaaS account or storage product.

The interface follows Notion's current monochrome workspace model: guided setup, a collapsible page tree, search and utility views, contextual formatting, slash commands, and a compact mobile editor. Quillflare keeps its own name and implementation while using those familiar interaction patterns.

## V1 scope

V1 is intentionally narrow:

- one password-gated owner workspace
- persisted onboarding and workspace identity
- nested pages with titles, slugs, icons, and ordering
- Home, Search, Templates, Settings, and Trash views
- contextual block editing, slash commands, and local draft recovery
- archive and publish states, including public page routes
- a React client served by a Cloudflare Worker with D1 persistence

Teams, multi-user permissions, billing, file uploads, and R2 are outside V1. V1 is implemented and locally verifiable; this repository does not claim a live deployment.

## Stack

- React 19, Vite, and TipTap
- Hono on Cloudflare Workers
- Cloudflare Workers Static Assets for the client bundle
- Cloudflare D1 for application data
- TypeScript, Vitest, and pnpm

## Quickstart

Requirements: Node.js, Corepack, and a Cloudflare-compatible `pnpm` install. The repository pins `pnpm@10.15.1` through `package.json`.

```bash
git clone <repository-url> quillflare
cd quillflare
corepack enable
pnpm install
cp .dev.vars.example .dev.vars
pnpm db:migrate:local
pnpm dev
```

Set a local-only `OWNER_PASSWORD` and a long random `SESSION_SECRET` in `.dev.vars`, then open the URL printed by Vite. The Cloudflare Vite plugin runs the React client and Worker together against local D1.

The local database is disposable development state. Use [docs/DEPLOY.md](docs/DEPLOY.md) for the Cloudflare Free deployment path and [docs/BACKUP.md](docs/BACKUP.md) for recovery.

The phased product scope and acceptance boundaries live in [docs/PRD.md](docs/PRD.md).

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the Vite development server |
| `pnpm build` | Type-check and build the client and Worker bundle |
| `pnpm typecheck` | Run TypeScript project checks |
| `pnpm test` | Run the Vitest suite once |
| `pnpm check` | Run the free-tier guard, typecheck, tests, and production build |
| `pnpm free-tier:check` | Reject Cloudflare bindings outside the V1 free-tier contract |
| `pnpm password:hash` | Interactively generate the production owner password hash |
| `pnpm db:migrate:local` | Apply D1 migrations to the local database |
| `pnpm db:migrate:remote` | Apply D1 migrations to the configured remote database |
| `pnpm deploy` | Deploy the Worker and Static Assets with Wrangler |

## Cost boundary

**Free means zero required spend while usage stays within Cloudflare's free quotas. It does not mean unlimited service.** V1 does not require R2, disposable account rotation, or quota sharding. See [docs/FREE-TIER.md](docs/FREE-TIER.md) for the limits and the guardrails they imply.
