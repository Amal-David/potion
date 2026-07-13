# Potion Product Requirements

## Product

Potion is a self-owned writing and knowledge workspace that runs entirely on a user's Cloudflare account. It combines a focused block editor with a Pagecast-style publishing path: private source pages live in D1, while selected pages receive stable public URLs.

The product is free-tier first, not unlimited. A normal personal workspace must require no paid Cloudflare product, custom domain, transactional email provider, or external database. When a published quota is reached, Potion fails explicitly instead of silently dropping content or routing around account limits.

## Users

- Indie builders who want durable notes beside their Cloudflare projects.
- Writers and researchers who want a private workspace with selective publishing.
- Small agent workflows that need structured page CRUD and export without a SaaS dependency.
- Technical users who value owning the deployment and database.

## Principles

- The user owns the deployment and data.
- Free-tier constraints are product requirements and executable checks.
- Private editing is the source of truth; public publishing is an explicit action.
- Export and recovery remain prerequisites for collaboration and AI.
- Agent automation uses scoped APIs, never disposable account rotation or quota sharding.

## V1: Personal Workspace And Collaboration

Status: implemented and deployed on Cloudflare Free.

### Outcomes

- Deploy one Pages project with a Pages Function, Static Assets, and one D1 database.
- Bootstrap an initial owner account without email or a custom domain, then sign in with an account username or email and password.
- Collaborate as an owner, editor, or viewer through secure invitation links without requiring email.
- Complete a guided workspace setup flow and land in a familiar monochrome workspace shell.
- Create nested pages, edit structured blocks, search, archive, and restore content.
- Navigate Home, Private pages, Templates, Settings, and Trash on desktop or mobile.
- Insert blocks with slash commands and format selected text contextually.
- Autosave with visible saving, saved, offline, and retryable error states.
- Publish and unpublish a page at a stable public route.
- Export a page or workspace as JSON and Markdown.

### Blocks

- Paragraph and headings 1-3.
- Bulleted, numbered, and task lists.
- Quote, code block, divider, link, and remote image.
- Bold, italic, strike, and inline code marks.

### Architecture

- React, Vite, and TipTap client delivered through Pages Static Assets.
- Hono API in the same Pages Function on the Workers runtime.
- D1 tables for pages, block documents, bounded revisions, accounts, memberships, invitations, user-bound sessions, and publish state.
- PBKDF2 bootstrap and account-password verification with signed HTTP-only sessions.
- No-store public responses in V1 so unpublish takes effect immediately.
- Local draft recovery until the server acknowledges a save.

### V1 acceptance

- A clean clone runs against local D1 from the README.
- Login, onboarding, create, persist, search, publish, public read, unpublish, restore, and export work.
- Private content is inaccessible without a valid session.
- Public routes reveal only currently published, non-archived pages.
- `pnpm check` passes the free-tier guard, typecheck, tests, and production build.
- Deployment needs no runtime product beyond one Pages Free project with a Function, Static Assets, and one D1 database.
- Owner, editor, and viewer permissions are enforced server-side; invitations are single-use, expiring, revocable, and hash-at-rest.

## V2: Structured Knowledge And Agents

Status: the first collections slice is implemented; agent access, imports, bulk publishing, and usage reporting remain pending.

### Outcomes

- Add lightweight databases without attempting full Notion parity.
- Make agent access explicit, scoped, and observable.
- Improve import, templates, and bulk publishing while preserving V1 exports.

### Shipped collections slice

- Collections with text, number, date, select, checkbox, and URL fields.
- Table, board, and list views with filters and sorting.
- Page-backed collection rows that open in the existing editor.
- Paginated row APIs, saved view configuration, and owner/editor/viewer enforcement.

### Remaining V2 scope

- Relation fields.
- Page and collection templates.
- Scoped API tokens for page, collection, search, and publish operations.
- HTML, Markdown, and Pagecast report import.
- Collection and multi-page publishing.
- Usage dashboard for Worker requests, D1 reads/writes, revision growth, and storage estimates.
- Versioned JSON import that can restore a V1 export.

### V2 constraints

- D1 remains the primary database and every list/search path is indexed and paginated.
- Binary uploads stay optional; remote media remains the zero-setup path.
- API tokens are revocable, hashed at rest, and narrower than owner sessions.
- Agent actions appear in a bounded audit log.

## V3: Realtime Collaboration And Assistance

### Outcomes

- Support small teams while preserving self-hosted ownership.
- Add realtime and AI only where Cloudflare's free allocation can degrade cleanly.

### Scope

- Durable Object-backed collaboration sessions using the SQLite storage backend available to Free accounts.
- Optional realtime presence and conflict-aware editing.
- Workers AI features for summaries, titles, task extraction, and search enrichment.
- Version comparison and restore UI.
- Optional R2 attachments after the operator explicitly enables R2 and accepts its account setup.
- Custom domains only when the account has an eligible zone; the branded `pages.dev` deployment remains supported without one.
- Scheduled backup and restore checks within available free quotas.

### V3 constraints

- Realtime collaboration and AI are optional modules, not requirements for opening existing pages.
- Potion reports approaching limits before enabling high-write or high-request workflows.
- No feature silently upgrades an account or creates billable usage.

## Non-goals

- A complete Notion clone.
- Infinite free multi-tenant hosting operated from one account.
- Disposable Cloudflare account creation or quota aggregation.
- Required outbound email infrastructure. Invitation links are complete without email; email delivery is an optional external-provider integration.
- Arbitrary HTML execution inside documents or public pages.

## Success Measures

- A new owner reaches the editor on `pages.dev` in under 15 minutes.
- No acknowledged edit is lost after reload or a transient save failure.
- Publish and unpublish visibility changes are immediate.
- A workspace can be recovered from D1 SQL or exported JSON without proprietary tooling.
- Typical personal usage remains comfortably below published Workers Free and D1 limits.

## Risks

- Free Worker CPU limits constrain expensive password hashing, rendering, and future AI orchestration.
- D1 row accounting punishes unindexed scans and overly frequent revisions.
- Realtime collaboration can consume request budgets quickly and must remain optional.
- R2 and custom-domain setup vary by Cloudflare account state and cannot be assumed.
- "Free Notion" positioning can attract abuse unless the product stays self-owned and explicit about quotas.
