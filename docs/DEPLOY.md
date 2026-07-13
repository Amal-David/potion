# Deploy on Cloudflare Free

This guide deploys Potion as one Cloudflare Worker with Worker Static Assets and one Cloudflare D1 database. That is the complete required footprint on Cloudflare Free; R2 and an email binding are not required.

**Free means zero required spend while usage stays within Cloudflare's free quotas. It does not mean unlimited service.** Do not rotate disposable accounts or split data across accounts to avoid limits.

The commands below use the Wrangler version already pinned in this repository. Cloudflare's references are [Workers Static Assets configuration](https://developers.cloudflare.com/workers/static-assets/binding/), the [Workers CLI deployment guide](https://developers.cloudflare.com/workers/get-started/guide/), [D1 getting started](https://developers.cloudflare.com/d1/get-started/), [D1 Wrangler commands](https://developers.cloudflare.com/d1/wrangler-commands/), and [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

## 1. Install and authenticate

Use a Cloudflare account on the Workers Free plan. From a clean checkout:

```bash
corepack enable
pnpm install
pnpm exec wrangler login
pnpm exec wrangler whoami
```

The login command opens Cloudflare's authorization flow. Stop if `whoami` does not show the account that should own the Worker and D1 database.

## 2. Create the D1 database

Create the remote database once:

```bash
pnpm exec wrangler d1 create potion
```

Wrangler prints a database UUID. In `wrangler.jsonc`, replace only the placeholder value of `d1_databases[0].database_id` with that UUID:

```jsonc
"database_id": "PASTE_THE_UUID_FROM_WRANGLER_HERE"
```

Keep these values aligned with the Worker and migration files:

- database name: `potion`
- binding: `DB`
- migrations directory: `migrations`

Confirm the database and binding target:

```bash
pnpm exec wrangler d1 list
pnpm exec wrangler d1 info potion
```

Do not create a second database as a quota workaround. Potion is designed around one database.

## 3. Apply migrations

Run the committed migrations against the remote database. If `migrations/` is absent from the checkout, the schema contract is not ready; do not invent ad hoc SQL as part of deployment:

```bash
pnpm db:migrate:remote
pnpm exec wrangler d1 migrations list potion --remote
```

The migration command prompts before applying changes. Review the list and stop if the target database or migration set is unexpected. For local development, use the separate local database:

```bash
pnpm db:migrate:local
```

Migration `0003_collaboration.sql` adds accounts, roles, invitations, and user-bound sessions. It deliberately discards pre-collaboration anonymous sessions, so every existing user must sign in again after it is applied. Take and verify a D1 export before applying it. Migrations are schema history, not a backup; use [docs/BACKUP.md](BACKUP.md) for recovery.

Migration `0004_collections.sql` adds lightweight databases, typed properties, saved views, page-backed rows, and property values. It is forward-only and preserves existing pages, accounts, memberships, and invitations.

## 4. Create secrets

For local Worker development, copy the names-only template and fill it locally:

```bash
cp .dev.vars.example .dev.vars
```

For the deployed Worker, enter each value through Wrangler so the values are stored as secrets rather than plaintext configuration:

```bash
pnpm exec wrangler secret put BOOTSTRAP_PASSWORD_HASH
pnpm exec wrangler secret put SESSION_SECRET
```

Wrangler prompts for each value. `SESSION_SECRET` should be a long, random value. One local way to produce one is:

```bash
openssl rand -base64 32
```

### Generate the bootstrap password hash

Run the checked-in helper and enter the owner passphrase at its hidden prompt:

```bash
pnpm password:hash
```

The helper emits the exact self-describing PBKDF2-SHA256 record consumed by the Worker. Paste that one-line output into `pnpm exec wrangler secret put BOOTSTRAP_PASSWORD_HASH`. Do not use a raw SHA-256 digest, `openssl passwd`, or plaintext. A missing or malformed hash fails closed in production.

`BOOTSTRAP_PASSWORD_HASH` authorizes creation of the first owner account only. `OWNER_PASSWORD_HASH` remains supported as a legacy fallback when the bootstrap secret is absent; configure one, not both. Once the owner exists, each account signs in with its username or email and its own password. Keep `OWNER_PASSWORD` local-only.

### Optional invitation email

Secure invitation links work on the required Free footprint and do not require email. To request email delivery, configure all four Worker secrets below; the Worker sends the invitation through an outbound `fetch` to the provider URL.

```bash
pnpm exec wrangler secret put EMAIL_PROVIDER
pnpm exec wrangler secret put EMAIL_API_URL
pnpm exec wrangler secret put EMAIL_API_KEY
pnpm exec wrangler secret put EMAIL_FROM
```

These secrets are optional and do not create a Cloudflare binding. Use an external provider whose current terms fit the deployment; provider free tiers and limits can change. Cloudflare Email Sending requires Workers Paid, so it is not part of this Free deployment path. See [COLLABORATION.md](COLLABORATION.md) for the invitation lifecycle.

The default work factor is intentionally bounded for the Workers Free CPU limit. Use a long, unique passphrase and keep the login rate limit enabled; increasing the work factor requires measuring the login route against the current Worker CPU ceiling.

## 5. Build and deploy to workers.dev

Run the checks and build the client before deploying. The existing Wrangler configuration uploads the client from `dist/client`, sends `/api/*` and `/p/*` through the Worker first, and serves the SPA fallback for client routes.

```bash
pnpm check
pnpm run deploy
```

On the first deployment, Wrangler may prompt you to choose or create the account's `workers.dev` subdomain. Accept that prompt to deploy to:

```text
https://<worker-name>.<account-subdomain>.workers.dev
```

Cloudflare does not consider this guide proof of a live deployment. Verify the actual result from the URL Wrangler prints:

```bash
curl -i https://<worker-name>.<account-subdomain>.workers.dev/api/health
```

The current health route returns `{"ok":true,"service":"potion"}` when that route is present in the deployed Worker. Treat any other response as a deployment or backend-contract issue, not as a successful launch.

## 6. First deploy checklist

- D1 `database_id` is the UUID returned by `wrangler d1 create`.
- Remote migrations report no unexpected unapplied files.
- `BOOTSTRAP_PASSWORD_HASH` is generated by the same helper and format as the backend verifier, or `OWNER_PASSWORD_HASH` is intentionally retained as the legacy fallback.
- `SESSION_SECRET` is set as a Worker secret and is not in git.
- `0003_collaboration.sql` was reviewed, backed up, and applied; legacy sessions were invalidated.
- `0004_collections.sql` was applied; existing pages and collaboration data remain intact.
- Invitation links can be created without email; optional email secrets are configured only when outbound delivery is wanted.
- `pnpm check` passed before deploy.
- `pnpm free-tier:check` confirms only Static Assets and one D1 binding.
- The printed `workers.dev` URL and `/api/health` response were checked manually.
