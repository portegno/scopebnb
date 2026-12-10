# Prospecting ("Oportunidades")

Commercial follow-up for ScopeBnB (astronomy-club prospecting from
`veronica@scopeinbortle1.com`) lives in Firestore and in the admin at
`/admin/opportunities`. Two clients share the same data:

- **Gabriel** in the browser (Firebase auth + `prospecting.view` / `prospecting.manage`).
- The **GROK bot** (`scopebnb-prospecting-veronica`) via a token-authenticated API.

Scope: Remote Control with N.I.N.A. only (3 nights $150 / 1 week $300).

## Who does what
- **The site owns Gmail**: it reads the mailbox (sync) and sends replies, acting *as*
  `veronica@scopeinbortle1.com` through a service account with domain-wide delegation.
- **Sending is manual** from the admin ("Send now"), always a human action, with confirmation.
- **The bot never touches Gmail and never sends.** It reads/creates/updates opportunities, moves
  columns, adds notes, and writes draft replies that Gabriel reviews and sends.

## Data model (Firestore, all server-side via Admin SDK; no client access)
- `opportunities` — one per club (stage, club/contact data, summary, next action, threadIds, and
  denormalized counters: emailsSent/Received, awaitingUs, hasBounce, pendingDraftsCount, lastMessageAt).
- `opportunities/{id}/messages` — the email thread (from Gmail sync / CSV import).
- `opportunities/{id}/drafts` — reply drafts (`pending → sent | discarded`).
- `opportunities/{id}/activity` — timeline: internal notes + column history + lifecycle.
- `prospectingMeta/sync` — `lastSyncAt`.

Columns: New (not sent) · No chance · Cold · Likely · Won.

## Gmail setup (one-time, Workspace admin) — REQUIRED before read/send works
The site signs in as the mailbox using the existing Firebase service account via domain-wide
delegation. Until this is authorized, Sync/Send return a 502 "Gmail delegation is not authorized yet".

1. **Google Cloud Console** → IAM & Admin → Service Accounts → the ScopeBnB service account
   (`firebase-adminsdk-fbsvc@scopebnb.iam.gserviceaccount.com`). Confirm its **Client ID**:
   `107767843756656021643`.
2. **Google Workspace Admin** (admin.google.com) → Security → Access and data control →
   **API controls** → Domain-wide delegation → **Add new**:
   - Client ID: `107767843756656021643`
   - OAuth scopes:
     `https://www.googleapis.com/auth/gmail.readonly,https://www.googleapis.com/auth/gmail.send`
3. Make sure `veronica@scopeinbortle1.com` is a real mailbox in that Workspace.

No OAuth consent screen or refresh token is needed — delegation covers it.

## Environment
- `GMAIL_DELEGATED_USER=veronica@scopeinbortle1.com`
- Credentials: locally the SA key comes from `GOOGLE_APPLICATION_CREDENTIALS`
  (`./serviceAccountKey.json`); in production set the secret `GMAIL_SA_KEY` (the SA JSON):
  `firebase apphosting:secrets:set GMAIL_SA_KEY`.
- `PROSPECTING_BOT_TOKEN` — bearer token shared with the bot (`openssl rand -hex 32`).
- `PROSPECTING_SYNC_SECRET` — shared secret for the periodic sync trigger.

## Sync
- **Manual**: "Sync Gmail" button on the board (`POST /api/admin/prospecting/sync`, prospecting.manage).
- **Periodic**: `POST /api/prospecting/sync` with header `x-sync-secret: <PROSPECTING_SYNC_SECRET>`
  (or body `{ "secret": "…" }`). Point Cloud Scheduler at it (e.g. every 15 min). First run looks
  back 2 days; after that it advances `lastSyncAt`. Historical mail comes from the CSV import, not sync.
- Messages are associated to an opportunity by Gmail `threadId`, then by a contact email; otherwise a
  new opportunity (Cold) is created. Bounces (mailer-daemon / delivery-status) and auto-responders
  (Auto-Submitted / "out of office") are flagged and not counted as human replies.

## Bot API (`/api/prospecting/*`, `Authorization: Bearer <PROSPECTING_BOT_TOKEN>`)
- `GET /opportunities` (filters: `stage`, `awaiting`, `overdue`, `hasDraft`, `minDaysSinceContact`, `q`)
- `POST /opportunities` · `GET /opportunities/[id]`
- `PATCH /opportunities/[id]` — `{ action: "update" | "move-stage" | "note" | "contact-flag", ... }`
- `POST /opportunities/[id]/drafts` · `PATCH /opportunities/[id]/drafts/[draftId]` (edit pending)

The bot cannot send or approve. Sending is `POST /api/admin/opportunities/[id]/drafts/[draftId]`
`{ action: "send" }` from the admin (Firebase auth).

## Pending
- **Initial load**: `scripts/import-prospecting.ts` from `contactos_veronica.csv` (390 clubs) +
  `actividad_veronica.csv` (603 messages), associated by `thread_id`. Stage mapping:
  customer→Won, interested (asked price)→Likely, under-evaluation/no-reply/auto-only→Cold,
  bounce/reject→No chance.
- **Cloud Scheduler** job for periodic sync.
