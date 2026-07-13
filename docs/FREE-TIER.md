# Cloudflare Free-tier envelope

The limits below are the current published Cloudflare Free-plan values at the time of writing. Recheck the linked official pages before a production change because Cloudflare can change plan limits.

**Free means zero required spend while usage stays within the published quotas. It does not mean unlimited service.** Potion requires one Pages project with a Function, Static Assets, and one D1 database; it does not require R2, email delivery, or another Cloudflare binding. Do not rotate disposable accounts or shard quota across accounts.

## Workers Free limits

| Resource | Current Free limit | Potion guardrail |
| --- | ---: | --- |
| Worker requests | 100,000 requests per account per day, resetting at midnight UTC | Track daily requests and reserve headroom for login, saves, publishing, and health checks. |
| CPU time | 10 ms per HTTP request | Keep request handlers small; use indexed D1 queries and bounded payloads. |
| Worker size | 3 MB after compression | Keep runtime code small and serve the client through Static Assets instead of bundling it into the Worker. |
| Static asset files | 20,000 files per Worker version | Treat the asset count as a release budget; do not commit generated build output or unused media. |

Source: [Cloudflare Workers platform limits](https://developers.cloudflare.com/workers/platform/limits/). The same page also documents the 25 MiB individual static asset limit.

## D1 Free limits

| Resource | Current Free limit | Potion guardrail |
| --- | ---: | --- |
| Rows read | 5,000,000 rows per account per day | Select only required columns, use indexes, paginate page lists, and avoid unbounded scans. |
| Rows written | 100,000 rows per account per day | Batch intentional writes, avoid autosaving unchanged documents, and do not retry blindly. |
| Total storage | 5 GB per account | Monitor database size and keep old exports outside D1. |
| Maximum database size | 500 MB per database | Keep Potion on one compact database and reject oversized content before writing. |
| Databases | 10 databases per account | Use one `potion` database. A second database is for a deliberate recovery or test operation, not quota sharding. |

Sources: [Cloudflare D1 pricing and usage](https://developers.cloudflare.com/d1/platform/pricing/) for daily read/write/storage allowances and [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/) for database size and database count.

## Product guardrails

- Measure Workers requests, CPU time, D1 rows read, D1 rows written, D1 storage, and Static Asset file count before a release.
- Set an alert or manual review threshold below each ceiling. A ceiling is not a target; leave enough headroom for retries, migrations, login, and recovery work.
- Prefer one indexed page query over a full-table scan. Keep list responses paginated and keep save payloads bounded.
- Save only changed documents. Treat duplicate or retrying writes as a correctness and quota problem.
- Keep private content in D1 and authenticated API responses. Static Assets are for the client bundle and public assets, not private page data.
- When a budget is nearly exhausted, pause non-essential writes and exports and show an explicit service-unavailable state. Do not silently switch to a paid resource.
- Do not add R2 to hide growth. R2 is optional future storage, not a required service.

## Collaboration cost boundary

| Capability | Service boundary | Cost status |
| --- | --- | --- |
| Accounts, roles, secure invitation links | The required Pages Function, Static Assets, and one D1 database | Included in the Free footprint, subject to the limits above. |
| Invitation email | Optional external provider reached through outbound `fetch`; no Cloudflare binding | Optional. Provider free tiers, limits, and terms can change. |
| Cloudflare Email Sending | Cloudflare Workers Paid | Pending feature, commonly described as roughly $5/month but not a price guarantee. |
| Realtime editing, large attachments, high-volume delivery, or larger-scale operations | Additional services selected for the workload | Outside the Free footprint; evaluate current pricing and limits before enabling. |

Invitation links remain usable when optional email is not configured. Do not turn on a paid or larger-scale service as an invisible fallback.

## Fail-closed behavior

Fail closed means the product refuses an operation when it cannot prove that the operation is authorized, durable, and within the intended budget:

- If `BOOTSTRAP_PASSWORD_HASH` (or its legacy `OWNER_PASSWORD_HASH` fallback) or `SESSION_SECRET` is missing or malformed, bootstrap authentication and session creation must fail. There is no default password and no anonymous fallback to owner data.
- An invitation token is stored only as a hash, may be used once, expires, and can be revoked. A missing email configuration must leave link creation available rather than weaken invitation checks.
- If D1 returns a quota, availability, or write error, a save, archive, publish, or unpublish operation must return an explicit error. The UI may keep a local draft, but it must not display a failed save as successful.
- If request or database usage cannot be measured or the configured budget has been reached, protected writes stop until the operator verifies capacity. Public static assets may continue to be served by Cloudflare, but that is not evidence that protected API operations are healthy.
- A Function error, a Cloudflare limit response, and a successful application response are different states. Clients and operators must not treat a limit error as a successful write.

The checked-in Function validates bounded documents and collection views, paginates collection rows, fails protected writes explicitly on D1 errors, and retains retryable local page drafts. The repository-level `pnpm free-tier:check` command also rejects Cloudflare bindings outside Potion's free-tier contract.
