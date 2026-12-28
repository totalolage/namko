# Namko technical specification

The [functional specification](PRODUCT.md) defines household behavior. This document records the approved architecture. The EventLog section records the prototype decision and remaining validation.

## Application structure

Follow KvitBit’s local-first design (ADR 0014 at KvitBit revision `af8c487de892a121e766be1335d038f257c12eea`). Use Bun workspaces, TypeScript, Effect, Turborepo and Biome. Separate the domain and business rules, storage adapters, API contracts and shared presentation logic into packages. Keep platform-specific rendering in the applications.

| Application | Stack |
| --- | --- |
| Web UI | Effect UI, ETSX and Tailwind CSS |
| Mobile PWA and Android | Expo, React Native and Uniwind |
| Server | Effect HTTP API, Better Auth, PostgreSQL and Drizzle |

## AI enrichment (multi-asset illustrations and auto-translations)

Server-derived illustration packs and row-per-locale auto-translations live in a separate enrichment catalog outside `sync_operation`, so human edits never conflict with background AI work and adding new locales requires no sync schema migration. The server’s `Enrichment` Effect service tails `sync_operation` with a quiet-window debounce, runs a structured-output text LLM pass (OpenAI primary, optional Gemini fallback) to detect input language, translate into all configured locales, and match ingredients against existing household visual concepts, then runs a 2-stage profile-first image pipeline (`profile` 1:1 anchor → `icon` and, for recipes, `hero` in parallel) stored as WebP in the SHA-256 disk store. Existing textures remain readable. If a feature needs new seamless backgrounds, restore `texture` in `eagerVariantsFor` to enable both generation passes and their budget estimate. A PostgreSQL `ai_usage_ledger` enforces the household-wide monthly spending cap. It records conservative estimates, not provider invoices. Jobs that keep failing retry at doubling intervals of up to six hours, and unrelated edits do not restart them. Clients fetch `GET /api/enrichment`, cache manifests and immutable WebP blobs locally per membership (wiping on revocation), and refresh live on `enrichment` SSE events. The legacy `POST /api/photos/generate` endpoint and `PUT /api/photos/:id` route remain for compatibility with older clients and queued work. Recipe editors use the online enrichment queue for manual changes. Adjustment pins the current hero (or fallback profile) by digest through both job stages. Regeneration omits the reference. Both refresh the profile and its derivatives, keeping previously published images available during replacement.

## Release and deployment

GitHub Actions builds a signed Android APK with the household’s HTTPS origin embedded. Package the APK, web UI, installable PWA and API together in a versioned application image published to GHCR. The website offers the APK for manual download. The Android app checks that same server for newer signed releases and offers installation.

Install a TrueNAS Custom App using Docker Compose YAML and prebuilt images. Persist PostgreSQL data and household photos independently of the application image. Run migrations before starting the updated server. Pangolin provides HTTPS and routing to Namko. Namko handles Google sign-in through Better Auth without a second Pangolin login.

## App updates

Adopt KvitBit’s Android and PWA update paths as part of the stack. The [portable client logic](apps/mobile/src/updates/) is testable now. Expo bindings, screens, native installation, release endpoints and publishing are still planned. See the [stack audit](docs/kvitbit.md) for the corresponding checks.

### Publish and serve

GitHub Actions compares the Expo native runtime fingerprint against the latest published APK. On first release or native change, build a newly numbered signed APK and matching over-the-air (OTA) bundle. For compatible JavaScript changes, publish only a new bundle and carry forward the APK. Support dry-run, automatic, forced APK plus OTA, compatible OTA-only and targeted rollback to the embedded bundle. Reject an incompatible OTA-only release.

Package the release set with the versioned TrueNAS image. Preserve compatible runtime artifacts and their assets across upgrades. Promote only after health and artifact checks. Sign Expo manifests and rollback directives with Namko’s key, embed its public certificate and keep private signing keys outside the image. Use the same HTTPS origin for these routes.

| GET route | Contract |
| --- | --- |
| `/api/mobile/updates/manifest` | Expo Updates v1 signed update or rollback for the requested platform and runtime, or no update |
| `/api/mobile/updates/assets/:sha256` | Immutable content-addressed asset |
| `/api/mobile/releases/latest` | Version, versionCode, apkUrl, apkSha256, sizeBytes, native and JS minimums and optional obtainiumUrl. A 404 means no release yet. A failed lookup preserves the previous offer. |
| `/api/mobile/releases/:version/apk` | The signed APK for manual download and in-app installation |

### Android behavior

- For Android OTA downloads, sign the decoded byte length of each asset, including the launch bundle, in `extra.assetSizes` keyed by SHA-256. The Expo patch counts only missing files and reports decoded bytes read, even for compressed responses. Without a known positive total, show status text alone. Show preparation after the last byte until Expo finishes verification.
- Keep the patch in `apps/mobile/patches` so Expo fingerprints it. When upgrading expo-updates, refresh the patch against the pinned version, reinstall from a clean checkout and run `./gradlew :expo-updates:testDebugUnitTest --tests '*TransferProgressTest'` in the generated Android project.
- On a production cold start, allow 5 seconds for the OTA check and 15 seconds for download on the splash screen. Apply a ready update or rollback once. Open the cached app on failure or timeout and offer late downloads when ready. Avoid reload loops. Skip development builds.
- Check native and OTA offers independently on foreground return after 15 minutes. Show one optional banner. Prefer a newer APK and remember dismissal per offer for the session. Background-download APKs only on unmetered Wi-Fi. On metered connections wait for a tap. Verify origin, length, SHA-256, package identity, signing identity and version before installation. Use Android PackageInstaller with user confirmation and resume after permission changes. Hand managed installs to their updater with a manual download fallback.
- Send `X-Namko-App-Version: <versionCode>/<jsApiVersion>` to Namko’s versioned API. Track the highest native and JS requirements seen during the session from config, release metadata and HTTP 426 responses. A required upgrade has a blocking retry screen. Native takes precedence. A JS-only requirement needs a compatible update and reload. Rollback alone cannot satisfy it. Keep update routes available and verify a working upgrade path before raising either minimum.
- Preserve the journal, pending photos and durable cursor through installation, interruption and rollback. Recheck compatibility before resuming sync.

### Web and PWA

Serve the web build directly. For the PWA, precache the versioned public assets including lazy chunks before caching the shell. Serve the cached shell on navigation with network fallback. Activate complete builds only, retain the previous cache for open tabs and remove only stale Namko caches. Never put API responses, credentials or private photos in the service worker cache.

## One household per installation

Each person has a separate account. Manually seed the first member’s Google email in PostgreSQL. Their first verified sign-in activates the permanent root membership.

- **Invitation.** Any active member can enter a Google email in advance. A verified sign-in with that address grants access immediately. No invitation email service is required. The inviter becomes the member’s parent.
- **Access request.** A first verified sign-in without an invitation creates a pending request. This path is closed to declined and removed users. Show a waiting screen and withhold all household data. Any active member may approve or decline. The first decision accepted by the server wins. Other reviewers see the outcome. The successful approver becomes the new member’s parent.
- **Decline.** Show that access was declined. Subsequent sign-ins do not create another request. An explicit invitation can grant access later.
- **Removal.** Only a member’s direct or indirect ancestors may remove them. The root cannot be removed. Reparent the removed member’s direct children to that member’s parent, preserving their subtrees. Cancel unused invitations issued by the removed member.
- **Readmission.** A removed person cannot create an access request or be approved through an existing request. Only a new explicit invitation from an active member can restore access. Start a new membership under that inviter. Reject queued writes tied to the old membership even if readmission happened before the device reconnected. Clear local household data belonging to the revoked membership when removal is confirmed.

Membership decisions require server confirmation. A disconnected device learns about revocation only when it reconnects.

## Local-first operation

After initial sign-in and sync, household recipes, pantry restock and shopping work offline, including automatic session rollover. Share the sync engine across all clients.

Read from persisted local state and reflect edits immediately. Persist pending operations in a durable outbox. Use IndexedDB for the web UI and PWA. Target SQLite for the Android event journal, subject to the native checks below. Queue photo uploads separately from record changes.

Retry with stable operation IDs so delivery of the same operation twice has one effect. Pull confirmed changes, including deletions, through a resumable feed. Advance the saved cursor only after applying the corresponding changes durably. PostgreSQL notifications and server-sent events prompt connected clients to catch up. Fall back to polling when needed.

See [ADR 0001](docs/adr/0001-local-sync-engine-hardening.md) for the planned hardening of multi-tab coordination, non-shifting sync UX, sign-out guards, exponential backoff with wake triggers, and storage failure coverage.

## Reconciliation

Shopping sessions are derived deterministically from non-undone purchase timestamps and the household’s synced session thresholds (`settings` operation), with no manual `join` or `finish` operations required. Legacy `finish` operations in historical logs still seal their trips during replay. Preserve each shopper’s tick and undo sequence independently of upload order. A late sync can renumber, merge or split nearby sessions, so never compare a stored `trip` with a derived one. Each add, purchase and quantity edit lists in `seen` the related operations its device knew from the current and previous sessions, plus any older ones no later operation already lists. The projection follows `seen` back through those, so known edits never count as concurrent.

| Situation | Outcome |
| --- | --- |
| Milk carried over at session rollover, then a late purchase arrives | Remove only the purchased amount from the matching carryover. Preserve new additions. Ask if someone edited the carried quantity. |
| Two devices independently record the same item as bought in the same session | Preserve both records and ask whether they represent one shared purchase or separate purchases. Distinguish this case from retrying one operation. |
| Shoppers independently add the same item in a new session | Merge into one list, retain each addition and flag overlapping entries for review. |
| One person changes a recipe photo while another edits an amount | Merge the independent edits. Ask about conflicting edits to the same field. |

Any active member can resolve a shared shopping conflict. The first resolution the server accepts wins. Show the outcome to everyone.

## Effect EventLog

Use [Effect EventLog](https://effect.website/docs/v4/api/effect/eventlog/EventLog) as the preferred journal and replay implementation for household changes. Pin Effect 4.2.0 and isolate its unstable API in adapters. The [IndexedDB journal](https://effect.website/docs/v4/api/effect/eventlog/EventJournal) covers browsers. Use [SqlEventJournal](https://effect.website/docs/v4/api/effect/eventlog/SqlEventJournal) for the SQL prototype. Target the React Native SQLite driver on Android because there is no built-in AsyncStorage journal.

The journal owns durable outgoing record changes. Avoid a second outbox for the same edits. Return success from the upload callback only after the receiver commits and acknowledges the batch. A lost response must retry the same entry IDs. A distinct purchase ID represents a separate observation even for the same item. An undo references the original ID. A later re-tick gets a fresh ID.

Keep server membership checks, first-accepted decisions and household reconciliation in Namko. A device's local event order cannot decide which resolution the server accepted first. Treat projections as rebuildable. Never reuse a journal across membership generations.

The [SQLite prototype](packages/core/test/eventlog.test.ts) tests reopening, replay and a lost upload response using Bun. The journal import test simulates transport. Separate local experiments checked replay in Chromium IndexedDB and PostgreSQL 18. Before relying on the design in production, verify the Android driver on device, server authorization across removal and readmission, multi-device conflict resolution, migrations and reconnection through Pangolin. Keep photo bytes outside the journal.

## Engineering constraints

Use the [repository rules](AGENTS.md) and [formal checks](formal/README.md). Biome, the custom GritQL rules and their regression fixtures, Effect diagnostics, import cycles, TypeScript suppression checks, Knip, static complexity and coverage-adjusted CRAP run through the root check graph. The score baseline starts empty. CI runs the graph for pushes and pull requests and increases the shopping model bound nightly.

Extend the same test architecture as components land. Keep these obligations with the corresponding feature work.

- **Domain and sync.** Use Bun tests, exhaustive finite cases, generated inputs with independent oracles, and bounded TLA+ protocols with mutants, code replay and source digests. Add coverage for quantities, closure, carryover, membership ancestry, concurrent decisions, session isolation and release rollback as those implementations arrive.
- **Storage and HTTP.** Use PGlite for fast integration tests. Exercise real PostgreSQL contention and previous-release database compatibility on affected changes. Check contract and documentation parity and require an explicit local-read, queued-write or online-only decision for each API operation.
- **Clients.** Add import reachability, Effect UI update and rendering invariants, contrast checks, production build and static mount smoke tests. Run Playwright web and PWA journeys, Expo device flows and provider sign-in end to end nightly. Include offline restart, reconnect and signed APK upgrade scenarios.
- **Delivery.** Check dependency changes before installation, cache inputs and release artifacts. Keep product-specific checks tied to Namko's actual code. Invoicing fixtures, tax models and cloud release assumptions do not establish grocery behavior.

## Czech quantity labels

Generate the offline noun dictionary with [MorphoDiTa and MorfFlex](docs/unit-forms.md). The web, Android and server builds consume the same pinned data. Unknown or ambiguous spellings stay as entered. A label never changes a household unit ID.

The spelling relations in `packages/core/src/unit-forms.ts` are frozen for compatibility. They determine which historical links are valid, how their bases are selected and which existing units the picker combines. Changing these relations requires a replay compatibility decision. Extend language coverage through the dictionary generator.
