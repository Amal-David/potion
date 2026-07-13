# Backup, restore, and product export

Potion data is valuable content, not disposable cache. Keep at least one export outside Cloudflare and test a restore before relying on it.

**Free means zero required spend while usage stays within Cloudflare's free quotas. It does not mean unlimited service.** Backups do not require R2. Do not use disposable account rotation or quota sharding as a backup strategy.

## D1 SQL export

Wrangler exports the D1 schema and data as a SQL file. Store the export outside the repository because it may contain private writing:

```bash
mkdir -p backups
pnpm exec wrangler d1 export potion \
  --remote \
  --output="backups/potion-$(date -u +%Y%m%dT%H%M%SZ).sql"
```

Check that the file is non-empty, encrypt it at rest, and keep a copy in storage that is independent of the Cloudflare account. Do not commit `backups/` or upload it to a public bucket. The SQL export includes account records, password hashes, hashed session and invitation tokens, memberships, and any invitation delivery metadata; handle it as sensitive data.

The official procedure is [D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) and the command reference is [D1 Wrangler commands](https://developers.cloudflare.com/d1/wrangler-commands/). Cloudflare documents a 5 GiB `d1 execute --file` import limit; split a larger SQL file before importing.

## Restore from a SQL export

Restore into a fresh empty D1 database when possible so the original remains available for comparison:

```bash
pnpm exec wrangler d1 create potion-restore
pnpm exec wrangler d1 execute potion-restore \
  --remote \
  --file="backups/potion-YYYYMMDDTHHMMSSZ.sql"
```

Replace the filename with the verified export. Validate the restored schema and representative pages before pointing the Worker at the restored database. A restore changes data; do not apply an old export to the active database without an explicit decision and a current export first.

For an in-place SQL restore, use the same command with `potion` only after confirming that the SQL is from the intended database and that the import is safe for its current schema:

```bash
pnpm exec wrangler d1 execute potion \
  --remote \
  --file="backups/potion-YYYYMMDDTHHMMSSZ.sql"
```

The SQL export and restore path is separate from migrations. After recovery, reconcile the restored schema with the committed migration history before deploying application code. In particular, `0003_collaboration.sql` replaces anonymous sessions with user-bound sessions and drops legacy sessions; restoring a database from before that migration requires applying `0003` and signing users in again.

## Point-in-time recovery

D1 Time Travel is an additional recovery option for supported production databases. It is always on, but its Free retention window and restore behavior are plan limits. Inspect the database first:

```bash
pnpm exec wrangler d1 info potion
pnpm exec wrangler d1 time-travel info potion
```

Restore only after recording the bookmark or timestamp and confirming the destructive impact:

```bash
pnpm exec wrangler d1 time-travel restore potion \
  --bookmark="PASTE_VERIFIED_BOOKMARK_HERE"
```

Cloudflare's [D1 Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/) documentation explains the retention window and restore semantics. Time Travel is not a substitute for an export stored outside the account.

## JSON product export

JSON is the lossless product export and the preferred format for re-import or migration. The V1 exporter should produce UTF-8 JSON with:

- a top-level format/version identifier and export timestamp
- pages in stable order, retaining `id`, `parentId`, `title`, `slug`, `icon`, `position`, `isArchived`, `isPublished`, `updatedAt`, `revision`, and `publicUrl` where present
- the complete block document for each page, including block attributes, text, and marks
- explicit `null` values where the contract allows them, rather than silently dropping fields
- stable page IDs so parent relationships and future imports remain intact

JSON exports must never contain `BOOTSTRAP_PASSWORD_HASH`, `OWNER_PASSWORD_HASH`, `SESSION_SECRET`, password hashes, invitation tokens, session cookies, email-provider credentials, or other runtime secrets. The export timestamp may change between identical exports; the page order and content should otherwise be deterministic.

## Markdown product export

Markdown is the human-readable companion export, not a lossless replacement for JSON. The V1 exporter should:

- emit one UTF-8 Markdown file per page using a stable slug-based path
- preserve the page hierarchy in paths and include the page title as the document heading
- preserve ordinary headings, paragraphs, lists, task lists, links, emphasis, and code blocks when representable in Markdown
- include minimal front matter or comments for stable page ID, parent ID, slug, publication state, revision, and update time
- make unsupported block attributes visible or explainable rather than silently deleting content
- exclude account password hashes, invitation tokens, session secrets, cookies, and other runtime credentials

Markdown is for reading, sharing, and inspection. Use the JSON export or D1 SQL export for a round-trip restore.

## Recovery checklist

1. Stop editing and record the incident time and the last known-good export.
2. Choose the least destructive recovery point: a verified JSON/Markdown export, a SQL export, or a D1 Time Travel bookmark.
3. Restore into a fresh D1 database when possible and inspect representative pages, parent relationships, revisions, and publication flags.
4. Reconcile migrations and secrets before deploying the recovered application. Reapply `0003_collaboration.sql` when recovering a pre-collaboration export, then expect old anonymous sessions to be invalid.
5. Verify health, authentication, reads, writes, and public-page behavior manually.
6. Keep the original database and recovery artifacts until the restored deployment has been checked.
