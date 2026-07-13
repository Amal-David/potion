# Potion

Potion is a self-owned writing and knowledge workspace. It gives a small team a durable place to draft structured pages and publish selected pages without a separate SaaS account or storage product.

The interface follows Notion's current monochrome workspace model: guided setup, a collapsible page tree, search and utility views, contextual formatting, slash commands, and a compact mobile editor. Potion keeps its own name and implementation while using those familiar interaction patterns.

## Scope

Potion keeps a deliberately small deployment footprint:

- one Cloudflare Pages project with a Pages Function, Static Assets, and one D1 database on Cloudflare Free
- an initial owner account, followed by owner, editor, and viewer accounts
- secure link invitations for editors and viewers, without requiring email
- persisted onboarding and workspace identity
- nested pages with titles, slugs, icons, and ordering
- Home, Search, Templates, Settings, and Trash views
- contextual block editing, slash commands, and local draft recovery
- lightweight databases with typed properties and table, list, and board views
- archive and publish states, including public page routes
- a React client served by Cloudflare Pages with a Hono Function and D1 persistence

File uploads, R2, realtime collaboration, billing, and multi-workspace tenancy are outside this scope. The current Free deployment is [potion-cloud.pages.dev](https://potion-cloud.pages.dev). See [docs/COLLABORATION.md](docs/COLLABORATION.md) for account, role, invitation, and optional-email behavior.

## Stack

- React 19, Vite, and TipTap
- Hono on Cloudflare Pages Functions using the Workers runtime
- Cloudflare Pages Static Assets for the client bundle
- Cloudflare D1 for application data
- TypeScript, Vitest, and pnpm

## Quickstart

Requirements: Node.js, Corepack, and a Cloudflare-compatible `pnpm` install. The repository pins `pnpm@10.15.1` through `package.json`.

```bash
git clone https://github.com/Amal-David/potion.git
cd potion
corepack enable
pnpm install
cp .dev.vars.example .dev.vars
pnpm db:migrate:local
pnpm dev
```

Set a local-only `OWNER_PASSWORD` and a long random `SESSION_SECRET` in `.dev.vars`, then open the URL printed by Vite. For collaboration bootstrap, use `BOOTSTRAP_PASSWORD_HASH`; `OWNER_PASSWORD_HASH` remains a legacy fallback. The Cloudflare Vite plugin runs the React client and Worker together against local D1.

The local database is disposable development state. Use [docs/DEPLOY.md](docs/DEPLOY.md) for the Cloudflare Free deployment path and [docs/BACKUP.md](docs/BACKUP.md) for recovery.

The phased product scope and acceptance boundaries live in [docs/PRD.md](docs/PRD.md). Collaboration setup and migration details are in [docs/COLLABORATION.md](docs/COLLABORATION.md).

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the Vite development server |
| `pnpm build` | Type-check and build the client and Worker bundle |
| `pnpm build:pages` | Build the app and prepare the advanced-mode Pages Function |
| `pnpm typecheck` | Run TypeScript project checks |
| `pnpm test` | Run the Vitest suite once |
| `pnpm check` | Run the free-tier guard, typecheck, tests, and production build |
| `pnpm free-tier:check` | Reject Cloudflare bindings outside Potion's free-tier contract |
| `pnpm password:hash` | Interactively generate a PBKDF2 password hash for bootstrap or account setup |
| `pnpm db:migrate:local` | Apply D1 migrations to the local database |
| `pnpm db:migrate:remote` | Apply D1 migrations to the configured remote database |
| `pnpm run deploy` | Deploy the production app to `potion-cloud.pages.dev` |
| `pnpm deploy:worker` | Upload the route-disabled Worker rollback version |

## Cost boundary

**Free means zero required spend while usage stays within Cloudflare's free quotas. It does not mean unlimited service.** Potion does not require R2, disposable account rotation, or quota sharding. See [docs/FREE-TIER.md](docs/FREE-TIER.md) for the limits and the guardrails they imply.
