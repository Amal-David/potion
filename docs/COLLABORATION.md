# Collaboration

Potion collaboration uses the existing deployment footprint: one Cloudflare Pages project with a Pages Function, Static Assets, and one D1 database on Cloudflare Free. It does not require email, a custom domain, R2, Durable Objects, or another binding.

## Accounts and bootstrap

The first account is the workspace owner. Set `BOOTSTRAP_PASSWORD_HASH` to authorize that one-time owner bootstrap. `OWNER_PASSWORD_HASH` is accepted only as the legacy fallback when `BOOTSTRAP_PASSWORD_HASH` is absent. Do not set plaintext credentials in production; `OWNER_PASSWORD` is a localhost-only development fallback.

After the owner exists, accounts authenticate with a username or email plus their own password. Sessions are signed HTTP-only cookies backed by hashed, user-bound session tokens in D1.

## Roles

| Role | Permissions |
| --- | --- |
| Owner | Full workspace, page, publishing, member, role, and invitation administration. The owner cannot be removed or demoted through member management. |
| Editor | Read and create pages; edit, archive, restore, and publish pages. Cannot manage members or invitations. |
| Viewer | Read workspace and page content only. Cannot change pages, publishing, members, or invitations. |

Authorization is enforced by the Pages Function, not only by the client UI.

## Invitation links

Only an owner can create an invitation for an editor or viewer. The invite URL contains a high-entropy token that is shown when the invitation is created. D1 stores only its hash, never the raw token.

An invitation is single-use, has an expiry, and can be revoked before acceptance. Accepting a valid invitation creates or joins the invited account, records the membership, consumes the invitation atomically, and creates a session. Replayed, expired, revoked, or already accepted links cannot grant access.

Email is not required: an owner can copy and share the secure link directly.

## Optional invitation email

To send an invitation through an external provider, configure all of these Pages secrets:

```text
EMAIL_PROVIDER
EMAIL_API_URL
EMAIL_API_KEY
EMAIL_FROM
```

Potion uses outbound `fetch` to the provider API. These are secrets, not required Cloudflare bindings; when any is absent, link invitations continue to work and email delivery is reported as unconfigured. External provider free tiers, limits, and terms may change, so verify them before relying on delivery.

Cloudflare Email Sending requires Workers Paid. It is not part of the required Free deployment path. A Workers Paid feature is often described as roughly $5/month, but pricing is not guaranteed; verify Cloudflare's current pricing before enabling it. Realtime editing, large attachments, high-volume email, and larger-scale workloads also belong outside the Free footprint and need their own service and capacity decision.

## Migration and recovery

Apply `0003_collaboration.sql` with the normal D1 migration flow. It adds accounts, memberships, invitations, and user-bound sessions. It also intentionally drops legacy anonymous sessions because they cannot be safely attributed to an account. Existing users must sign in again after this migration.

Export and verify the D1 database before applying the migration. A D1 SQL backup includes sensitive account and token-hash data; encrypt it, keep it outside the repository, and do not expose it publicly. See [DEPLOY.md](DEPLOY.md) and [BACKUP.md](BACKUP.md) for the operational steps.
