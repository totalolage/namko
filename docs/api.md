# Namko HTTP API

The server in `apps/server` implements this contract. The shared client engine (`docs/client.md`) and both UIs depend on it, so coordinate changes here first. All routes are relative to the household HTTPS origin. Bodies are JSON unless noted. Every `/api` response sends `cache-control: no-store`, except photo bytes.

## Sessions

Better Auth serves Google sign-in under `/api/auth/*`. Start sign-in with `POST /api/auth/sign-in/social` `{ "provider": "google", "callbackURL": "/app" }`. The session is an HTTP-only secure cookie, so requests use `credentials: "include"`. Only a Google account with a verified email counts as signed in.

The server does not enable CORS. Mutations require `content-type: application/json` (photos use the image type), so cross-site forms cannot trigger them.

## Membership generations

A membership ID names one admission of one person. Readmission after removal creates a new ID. Every household and sync request after `GET /api/household` carries the caller's `membership`, and the server checks it against the caller's current active membership. A mismatch returns 403:

| Body | Meaning |
| --- | --- |
| `{ "error": "membership-stale" }` | The caller has a newer membership. Drop local data for the old one. |
| `{ "error": "membership-revoked" }` | The caller was removed and has no active membership. |
| `{ "error": "not-a-member" }` | The caller never held this membership. |

A missing or unverified session returns 401 `{ "status": "signed-out" }` on every route below.

## Household

Each operation is online-only. Decisions are serialized on the server, so the first accepted decision wins and later ones see the outcome.

### `GET /api/household`

Resolves the signed-in person and admits them when allowed. In order: an existing active membership; the manually seeded root email on its first verified sign-in; an open invitation for the email; otherwise an access request.

| Status | Body |
| --- | --- |
| 200 | `{ "status": "active", "membership": "…", "email": "…", "name": "…", "root": false }` |
| 200 | `{ "status": "waiting" }` — a pending access request. No household data. |
| 200 | `{ "status": "declined" }` — the request was declined. Signing in again does not create another. |
| 200 | `{ "status": "removed" }` — removed, and no new invitation exists. No request is created. |
| 401 | `{ "status": "signed-out" }` |

### `GET /api/household/members?membership=`

```json
{
  "me": "<caller membership id>",
  "members": [{ "membership": "…", "email": "…", "name": "…", "parent": "…" , "root": false, "removable": true }],
  "requests": [{ "id": "…", "email": "…", "name": "…" }],
  "invitations": [{ "email": "…", "inviter": "<membership id>" }]
}
```

`members` lists active members. `parent` is `null` only for the root. `removable` is true when the caller is a direct or indirect ancestor. `requests` lists pending requests and `invitations` lists unused ones.

### `POST /api/household/invitations` `{ membership, email }`

The email is trimmed and lowercased. A verified Google sign-in with that address joins immediately with the inviter as parent, even after a decline or removal.

| Status | Body |
| --- | --- |
| 201 | `{ "email": "…", "inviter": "<membership id>" }` |
| 400 | `{ "error": "invalid" }` |
| 409 | `{ "error": "duplicate" }` — already an active member or already invited |

### `POST /api/household/requests/:id` `{ membership, decision: "approve" | "decline" }`

Approval admits the requester with the approver as parent.

| Status | Body |
| --- | --- |
| 200 | `{ "decision": "approve" \| "decline", "by": "<membership id>" }` |
| 404 | `{ "error": "not-found" }` |
| 409 | `{ "decision": "approve" \| "decline", "by": "<membership id>" }` — already decided by someone else. `decision` is `"superseded"` and `by` is `null` when an invitation admitted the person first. |

### `DELETE /api/household/members/:target?membership=`

Only a direct or indirect ancestor can remove a member. The root cannot be removed. The removed member's direct children move to the removed member's parent, and their unused invitations are cancelled. Their pushes, pulls and photo uploads fail with `membership-revoked` from that moment. Open event streams for that membership receive `revoked` and close.

| Status | Body |
| --- | --- |
| 200 | `{ "removed": "<membership id>" }` |
| 403 | `{ "error": "forbidden" }` — not an ancestor, or the target is the root |
| 404 | `{ "error": "not-found" }` |
| 409 | `{ "error": "removed" }` — already removed |

## Sync

The client journal is the outbox. Writes are queued locally and pushed later. Pulls are resumable by cursor.

### Operations

Each pushed operation must decode with `Operation` in `packages/core/src/operations.ts`, and its `membership` must equal the request's `membership`. Clients record new operations with the stricter `NewOperation`, so every new `buy` requires a positive finite `amount`. The server still accepts a legacy unmeasured `buy`: a phone may have queued it before updating, and refusing it would block every later edit in that outbox. Journals decode these with `Operation` too. The server stores the decoded operation, so unknown fields are dropped. One invalid operation rejects the whole batch with 400 and stores nothing. The server reads `id`, `membership`, `trip`, `at`, `kind` and, on `resolve`, `conflict`.

### `POST /api/sync/push` `{ membership, operations }`

At most 500 operations per request. The server commits the batch before it answers, so a 200 acknowledges every operation in it. Retrying an ID that is already stored has no further effect.

```json
{ "accepted": ["…"], "duplicate": ["…"], "superseded": [{ "id": "…", "winner": "…" }] }
```

`superseded` lists `resolve` operations whose conflict already had an accepted resolution. They are still stored and acknowledged, but the earlier `winner` decides the conflict. Clients apply the same rule from the feed: the first `resolve` for a `conflict` in cursor order wins.

| Status | Body |
| --- | --- |
| 400 | `{ "error": "invalid" }` — malformed body, an operation that fails the schema or one whose `membership` differs from the request |
| 403 | Membership errors above |
| 409 | `{ "error": "id-conflict", "id": "…" }` — the ID belongs to a different membership. Nothing in the batch was stored. |

### `GET /api/sync/pull?membership=&cursor=&limit=`

`cursor` starts at `0`. `limit` defaults to 500 and is capped at 500. Operations come back in commit order, including deletions and operations from every member.

```json
{ "operations": [{ "id": "…", "kind": "add", "…": "…" }], "cursor": 42, "more": false }
```

Save the operations and the returned `cursor` in one local transaction. Pull again while `more` is true. Pushes are serialized on the server, so a later commit never receives a lower cursor.

### `GET /api/sync/events?membership=`

A server-sent event stream that prompts pulls. PostgreSQL `NOTIFY` drives it.

| Event | Data |
| --- | --- |
| `cursor` | `{ "cursor": 42 }` — sent on connect and after each committed push |
| `enrichment` | `{ "revision": 7 }` — sent when AI translations or generated asset variants update |
| `revoked` | `{ "membership": "…" }` — this membership was removed. The stream then closes. |

A comment line is sent every 20 seconds to keep proxies open. On any error, fall back to polling the pull route.

## Session settings

Clients send `sessionSettings=1` on pulls. A page containing a `settings` operation, which stores the household's shopping session thresholds, requires this capability. Older readers receive HTTP 426 with `minSupportedJsApiVersion: 10` and resume at the same cursor after upgrading. Everything else in automatic shopping sessions uses existing operations. The server still accepts and delivers retired operations such as `join` and `finish`, so journals from older clients keep syncing.

## Pack sizes

Clients that support sized cups also send `cupSizes=1`. A purchase in `kelímek` retains its unit and records the contents of one cup in `pack`. A page containing such a purchase requires this capability. Older readers receive HTTP 426 with `minSupportedJsApiVersion: 9` and resume at the same cursor after upgrading. Unsized cups remain compatible.

Deploy the server before clients start writing pack sizes. Clients send `packSizes=1` on pulls alongside the existing capabilities. A `buy` in `balení` counts packs in `amount` and may include `pack` with the amount and unit inside one pack. Without the flag, a page containing `buy.pack` returns HTTP 426 with `minSupportedJsApiVersion: 8` before an older client can discard the contents. Upgrade or reload and retry from the same cursor. Purchases without contents do not require this flag.

## Recipe units

Clients supporting shopping edits send `shoppingEdits=1` alongside `recipeUnits=1` and `itemPhotos=1` on pulls. A page containing `set.name` (household rename) or `move.unit` (trip-only move, including an empty unit) requires this capability. Otherwise the server returns HTTP 426 with `minSupportedJsApiVersion: 4`. Deploy the server first. Upgrade or reload the client and retry from the same cursor.

Clients supporting recipe units send `recipeUnits=1` alongside `itemPhotos=1` on pulls. A page containing a `unit` or `link` operation or a recipe ingredient with a `toTaste` field requires this capability. Otherwise the server returns HTTP 426 with `minSupportedJsApiVersion: 3` before advancing the cursor. Deploy the server first. Upgrade or reload the client and retry from the same cursor.

A `unit` operation adds a household name in `unit`. A `link` equates positive `fromAmount` of `from` with `toAmount` of `to`. Equal amounts link aliases. Include `forItem` for ingredient-specific package contents. Recipe ingredients marked `toTaste: true` carry `amount: null` and an empty `unit`.

## Photos

Photo bytes live on disk outside the journal and the database. A recipe cover uses `photo`. A shopping `add`, a `set` or a recipe ingredient line can carry `itemPhoto` when attaching or replacing the household item's photo. Use the same ID format as uploads. Omit the field for ordinary edits. A photo-only shopping edit carries `photoOnly: true` on `set`, so replay skips the quantity even when a concurrent addition or removal arrived first. Updated clients send `itemPhotos=1` on pulls. Without it, a page containing an item photo or a photo-only edit returns HTTP 426 (JS API 2) before the old client can discard fields and advance its cursor. Upgrade Android or reload the updated web app to resume at the same cursor. Deploy the server before clients start writing these edits. The latest explicit replacement by operation time and then ID wins across merged items. If several lines in one edit replace the same photo, the last explicit replacement wins. Clients read the resulting ID from `itemPhotos` by canonical item ID.

### `POST /api/photos/generate`

An active member can request a JPEG preview online. Send JSON with `membership`, `name` and an `ingredients` array of up to 64 names. Each name must be trimmed and contain 1–256 characters. For a single grocery item, include `"subject": "ingredient"`, use the item name and send an empty `ingredients` array. Omit `subject` for a prepared dish. For either subject, optionally include `instructions` with 1–500 trimmed characters describing the requested image. OpenAI is always first. After the user confirms generation, the mobile app includes `"fallback": "gemini"` so Google Gemini can receive the same names and instructions if OpenAI is unavailable. Omission keeps older clients on OpenAI alone. Membership and existing photos stay out of the prompt.

By default, success returns `200 image/jpeg` with `Cache-Control: no-store`. Sending `Accept: application/x-ndjson` opts into a non-cacheable stream. After input and membership checks, the response is HTTP 200. Each line ends with LF. Zero or more `{"type":"preview","image":"…"}` records precede one `{"type":"complete","image":"…"}` or `{"type":"error","status":502}`. Images are base64 JPEGs. The error status carries the same numeric generation failure code as the JPEG endpoint. Treat a missing terminal record as failure. Only the complete image may be saved.

Nothing is persisted by this endpoint. Clients queue the chosen image through the usual upload path and associate it with the recipe or household item on save. Never enqueue generation or retry a provider. With the fallback flag and a configured Gemini key, an OpenAI quota error or HTTP 402, 429, 500, 502 or 503 permits one Gemini call inside the same household allowance. A timeout, safety refusal, malformed result or failure after the OpenAI stream opens does not. A request may incur a charge even if the client stops waiting.

Invalid input returns 400. Authentication and membership checks apply as for uploads. Exhausted provider credit or Gemini free-tier rejection returns 402 (`generation-quota`). A busy generator, temporary provider rate limit or exhausted household allowance returns 429, upstream failures return 502 and missing configuration returns 503.

### `PUT /api/photos/:id?membership=`

The body is the image, with `content-type: image/jpeg`, `image/png`, `image/webp` or `image/heic`. Maximum 10 MiB. The upload is idempotent per ID, so an interrupted upload is retried whole.

| Status | Body |
| --- | --- |
| 201 | `{ "id": "…", "sha256": "…" }` |
| 200 | The same, when the same bytes were already stored |
| 400 | `{ "error": "invalid" }` — bad ID, type or empty body |
| 413 | `{ "error": "too-large" }` |
| 422 | `{ "error": "photo-conflict" }` — the ID already holds different bytes. Do not retry. |

### `GET /api/photos/:id`

Requires an active membership. Returns the bytes with their content type and `cache-control: private, no-store`. 404 when unknown.

## AI enrichment (multi-asset illustrations and auto-translations)

Server-derived visual packs (`profile`, `hero`, `icon`, optional legacy `texture`) and row-per-locale auto-translations live outside `sync_operation` so offline human edits never conflict with background AI work. Clients cache the manifest and immutable WebP blobs locally per membership and clear them on revocation.

### `GET /api/enrichment?membership=&since=`

Returns the current enrichment manifest (`revision`, `locales`, `entities`, `concepts`, `translations`), or `304` when `since` is already up to date.

### `GET /api/enrichment/blobs/:sha256`

Requires an active membership. Returns generated WebP bytes with `cache-control: private, no-store` so clients own per-membership offline storage and wipe blobs on revocation. 404 when unknown.

### `POST /api/enrichment/regenerate` `{ membership, entityKind, entityId, instructions?, referenceSha256?, detach? }`

Enqueues a high-priority regeneration job for an existing ingredient or recipe. Optional trimmed instructions are limited to 500 characters. For recipe adjustments, send the SHA-256 of the current hero or, when absent, its fallback profile. A stale or unrelated reference, an ingredient reference or a reference with detach returns 400. Omit the reference for a fresh image. Pass `detach: true` to split an ingredient off a shared visual concept onto its own dedicated pack. Returns `202 { "queued": true }`.

### `GET /api/enrichment/settings?membership=`

Returns `{ "settings": { enabled, geminiFallback, monthlyCapMicrousd, locales }, "month": "YYYY-MM", "spentMicrousd": 0 }`.

### `PUT /api/enrichment/settings` `{ membership, enabled?, geminiFallback?, monthlyCapMicrousd?, locales? }`

Updates household AI settings and monthly spending cap. Adding new locale codes enqueues low-priority translation backfills for existing recipes and ingredients. Raising the cap resumes budget-paused jobs.

## Runtime configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | For the household API | PostgreSQL URL. Without it the server serves only the status page, health and release routes. |
| `BETTER_AUTH_URL` | With Google | Public HTTPS origin, for example `https://namko.f8y.dev`. |
| `BETTER_AUTH_SECRET` | With Google | Session signing secret. |
| `GOOGLE_CLIENT_ID` | With Google | Google OAuth client ID. Without it every household route answers 401. |
| `GOOGLE_CLIENT_SECRET` | With Google | Google OAuth client secret. |
| `PHOTO_DIR` | No | Photo byte directory. Defaults to `/data/photos`. Mount it on persistent storage. |
| `ANDROID_SIGNING_SHA256` | No | APK signing SHA-256 fingerprints for `/.well-known/assetlinks.json`, comma separated. Without a valid value Android does not verify `/app` links and opens them in the browser. |

Apply `packages/db/drizzle` migrations before starting a new server version. Seed the root with `INSERT INTO household_seed (email) VALUES ('root@example.com')`.

## Health

`GET /api/health` returns `{ "service": "namko", "status": "ok" }`. `GET /api/ready` returns `ready` when PostgreSQL answers.

## Delivery policy

The table describes what clients do when disconnected. Pull refreshes the durable mirror from which screens read. Push and photo uploads drain their separate durable queues. Better Auth owns the wildcard, including Google sign-in and sign-out. Android uses the [browser handoff](android-login.md). The contract test compares this inventory with the routes in the server.

| Operation | Policy |
| --- | --- |
| `* /api/auth/*` | online only |
| `GET /api/auth/android/start` | online only |
| `GET /api/auth/android/finish` | online only |
| `POST /api/auth/android/exchange` | online only |
| `GET /api/health` | online only |
| `GET /api/ready` | online only |
| `GET /api/household` | online only |
| `GET /api/household/members` | online only |
| `POST /api/household/invitations` | online only |
| `POST /api/household/requests/:id` | online only |
| `DELETE /api/household/members/:target` | online only |
| `POST /api/sync/push` | queued write |
| `GET /api/sync/pull` | local read |
| `GET /api/sync/events` | online only |
| `POST /api/photos/generate` | online only |
| `PUT /api/photos/:id` | queued write |
| `GET /api/photos/:id` | online only |
| `GET /api/enrichment` | local read |
| `GET /api/enrichment/blobs/:sha256` | online only |
| `POST /api/enrichment/regenerate` | online only |
| `GET /api/enrichment/settings` | online only |
| `PUT /api/enrichment/settings` | online only |
| `GET /api/mobile/releases/latest` | online only |
| `GET /api/mobile/releases/:version/apk` | online only |
| `GET /api/mobile/updates/manifest` | online only |
| `GET /api/mobile/updates/assets/:sha256` | online only |
