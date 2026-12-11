# ScopeBnB — Prospecting Bot API (GROK agent)

API for the `scopebnb-prospecting-veronica` agent to manage the **Opportunities**
("Oportunidades") section: list, read, create (single + bulk), dedupe, update,
move column, draft, and **send campaign mail autonomously**.

> This is the real, deployed API. It lives under `/api/prospecting/*` and uses the
> `PROSPECTING_BOT_TOKEN` bearer. (There is **no** `/api/bot/*` / `SCOPEBNB_BOT_TOKEN`.)

## Base URL & auth

- Base: `https://scopebnb.com` (also reachable at `https://scopebnb--scopebnb.us-central1.hosted.app`)
- Every request: `Authorization: Bearer <PROSPECTING_BOT_TOKEN>`
- The token is a Cloud Secret Manager secret (revocable/rotable). Read its value with:
  `firebase apphosting:secrets:access PROSPECTING_BOT_TOKEN --project scopebnb`
- Errors: `401` bad/missing token, `404` not found, `409` conflict (flags / already replied),
  `422` unprocessable (e.g. bounced), `400` bad input, `503` capability disabled.

## Rules the server enforces (you don't have to)

- Every write made with this token is recorded with `author: "bot"`.
- **Contact flags are respected**: a ficha with any `doNotContact` or `isCustomer`
  contact rejects drafting (`409`) and auto-send (`409`).
- **Send model** (`POST .../[id]/send`):
  - The bot **sends campaign mail autonomously** (first contact + bumps) to clubs
    that have **not replied yet** — no approval needed.
  - Once a club **replies** (`emailsReceived > 0`), the server **refuses** auto-send
    (`409`): those follow-up replies must be **drafted** for a human to approve.
  - Autonomous send is behind a kill-switch env `PROSPECTING_BOT_SEND_ENABLED`
    (OFF by default → `503`). Until it's `true`, use drafts.
  - Idempotent on `dedupeKey`: the same campaign step never sends twice.

## Stages (Kanban columns)

`new` (Nuevos sin enviar) · `no_chance` · `cold` · `likely` · `won`.
New fichas default to `new`; after a successful campaign send they auto-advance to `cold`.

---

## 1. List — `GET /api/prospecting/opportunities`

Query params (all optional): `stage`, `awaiting=true` (last msg is theirs, unanswered),
`overdue=true` (follow-up due), `hasDraft=true`, `bounced=true`, `minDaysSinceContact=<n>`,
`q=<text>` (club/person/email), `limit=<n>`, `offset=<n>`.

```bash
curl -s "https://scopebnb.com/api/prospecting/opportunities?awaiting=true&limit=50&offset=0" \
  -H "Authorization: Bearer $TOKEN"
# -> { "opportunities": [ ... ], "total": 385, "offset": 0, "limit": 50 }
```

## 2. Detail — `GET /api/prospecting/opportunities/:id`

Full ficha: club, contacts, Gmail thread (`messages`), `drafts`, `activity` (notes +
column history), next action.

```bash
curl -s "https://scopebnb.com/api/prospecting/opportunities/$ID" -H "Authorization: Bearer $TOKEN"
# -> { "opportunity": { ..., "messages": [...], "drafts": [...], "activity": [...] } }
```

## 3. Check duplicates — `POST /api/prospecting/opportunities/check-duplicates`

Returns which emails / **custom** domains / club names already exist (any stage,
including rejected/bounced/customers). Use it as an exclusion list before creating.
(Free providers like gmail.com/gmx.de are ignored for domain matching.)

```bash
curl -s -X POST "https://scopebnb.com/api/prospecting/opportunities/check-duplicates" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"emails":["info@club.org"],"domains":["club.org"],"clubNames":["Club Astro"]}'
# -> { "emails": {"info@club.org": {id,stage,clubName}|null},
#      "domains": {"club.org": [ {id,stage,clubName}, ... ]},
#      "clubNames": {"Club Astro": {id,stage,clubName}|null} }
```

## 4a. Create one — `POST /api/prospecting/opportunities`

Body (all fields optional except at least a contact or club name is sensible):
`stage` (default `new`), `clubName`, `country`, `region`, `city`, `macroRegion`,
`website`, `contacts: [{ email, name?, role? }]`, `summary`, `nextAction`,
`nextFollowupAt`, `threadIds`.

```bash
curl -s -X POST "https://scopebnb.com/api/prospecting/opportunities" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"clubName":"Club Astro","country":"USA","website":"club.org",
       "contacts":[{"email":"info@club.org","name":"Jane"}]}'
# -> 201 { "opportunity": { ... } }
```

## 4b. Create many — `POST /api/prospecting/opportunities/bulk`

Up to 200 per call. Duplicates are skipped by default (matched by exact email,
custom domain or club name, against existing fichas and earlier items in the batch).
Set `"skipDuplicates": false` to force-create.

```bash
curl -s -X POST "https://scopebnb.com/api/prospecting/opportunities/bulk" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"opportunities":[ {"clubName":"A","contacts":[{"email":"a@a.org"}]},
                         {"clubName":"B","contacts":[{"email":"b@b.org"}]} ]}'
# -> 201 { "created": [ ... ], "skipped": [ {index,clubName,reason,existing} ],
#          "summary": { "requested": 2, "created": 2, "skipped": 0 } }
```

## 5. Update / move / note / flag — `PATCH /api/prospecting/opportunities/:id`

One body per call, discriminated by `action`:

```bash
# Update fields (club/contacts/next action/follow-up date)
-d '{"action":"update","patch":{"nextAction":"call","nextFollowupAt":"2026-12-20"}}'
# Move column (history logged, author bot)
-d '{"action":"move-stage","to":"likely","reason":"replied interested"}'
# Shortcuts: won / no_chance
-d '{"action":"sale"}'      # -> won
-d '{"action":"close"}'     # -> no_chance
# Internal note
-d '{"action":"note","text":"left voicemail"}'
# Contact flag (stop contacting someone, or mark a customer)
-d '{"action":"contact-flag","email":"info@club.org","flag":"doNotContact","value":true}'
```

## 6. Draft a reply — `POST /api/prospecting/opportunities/:id/drafts`

Creates a `pending` draft for a human to send from the admin. Use this for
**follow-up replies** once a club has responded.

```bash
curl -s -X POST "https://scopebnb.com/api/prospecting/opportunities/$ID/drafts" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"subject":"Re: your question","body":"Hi, yes — ...","inReplyToMessageId":"<msg-id>"}'
# -> 201 { "draft": { ... } }   |   409 if the ficha is do-not-contact/customer
```

Edit a pending draft: `PATCH /api/prospecting/opportunities/:id/drafts/:draftId`
with `{ "subject"?, "body"? }`.

Discard a draft (soft): `DELETE /api/prospecting/opportunities/:id/drafts/:draftId`
— use it to clean up a first-contact draft you've superseded with an autonomous send.

```bash
curl -s -X DELETE "https://scopebnb.com/api/prospecting/opportunities/$ID/drafts/$DRAFT_ID" \
  -H "Authorization: Bearer $TOKEN"
# -> { "draft": { ..., "status": "discarded" } }
```

## 7. Send campaign mail autonomously — `POST /api/prospecting/opportunities/:id/send`

Sends a predefined campaign message (first contact / bump) as the mailbox,
**without approval**. Refused (`409`) if the club has already replied — draft instead.

```bash
curl -s -X POST "https://scopebnb.com/api/prospecting/opportunities/$ID/send" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"subject":"A world-class telescope for your club","body":"Hi ...",
       "dedupeKey":"campaign-remote-week:touch-1"}'
# -> { "sent": true, "alreadySent": false, "messageId": "...", "to": ["info@club.org"],
#      "opportunity": { ... } }
# -> 503 if PROSPECTING_BOT_SEND_ENABLED is off
# -> 409 if the club replied (do a draft) or the ficha is do-not-contact/customer
# -> 422 if the ficha has a bounced address
```

**Always pass a stable `dedupeKey`** per campaign step so a retry never double-sends.
