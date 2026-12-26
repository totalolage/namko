# KvitBit adoption audit

Use KvitBit `af8c487de892a121e766be1335d038f257c12eea` as the architecture baseline. It contains ADR 0014 and the shared sync engine. The local checkout at `f017f51081ed7396c334776e42fd972873c069e4` supplied the portable updater code and lacks that ADR. Compare both by revision, especially when importing mobile code. The pinned revision also integrates the splash screen with reload, download progress and installation recovery. Use Namko branding, versions and signing identities.

This is a comparison of architecture decisions, source boundaries, tests and workflows. A planned gate means the work is still open. Milestone numbers refer to the [roadmap](../ROADMAP.md).

## What runs here

- **Checks.** Namko runs Bun, Effect TypeScript diagnostics, Biome and GritQL fixtures, ETSX lint, cycle and suppression checks, Knip, complexity, coverage and bounded shopping verification through Turbo. Compare [CI](../.github/workflows/ci.yml) and [repository rules](../AGENTS.md). Additional KvitBit jobs below still need equivalents.
- **Prototypes.** [EventLog tests](../packages/core/test/eventlog.test.ts) exercise SQLite replay and retries. The [mobile update modules](../apps/mobile/src/updates/) exercise decisions and Effect checks with test doubles. Neither demonstrates a production phone syncing or installing an update.
- **Deployment.** The [Compose smoke test](../deploy/smoke.sh) checks a Bun status page and health endpoint. Release distribution, authenticated household operations and the real client builds remain open.

## Missing or partial capabilities

| KvitBit evidence at the pinned revision | Namko implementation and acceptance check |
| --- | --- |
| ADRs 0004 and 0012, packages/domain, core, adapters, api-contract | **1A–1D.** Keep pure decisions separate from user-authorized operations and runtime jobs. Inject adapters. Test that background work cannot inherit a different member’s authority. |
| ADRs 0006–0008, packages/effect-ui-jsx, packages/ui-port, apps/web/test/verify | **1E.** Share view models, translation keys, formatters and theme tokens. Wire Effect UI model/update/view and ETSX on web, Expo and Uniwind on mobile. Check Czech and Ukrainian strings, accessibility, contrast, render invariants and imports across the approved sizes. |
| ADR 0014, packages/ui-port/src/local, formal/local-outbox | **1A–1D.** Separate confirmed records from pending edits. Preserve the original revision and operation identity on retry. Generate a coverage table from the API contract and reject unclassified operations. Block UI imports that bypass local policy. Use EventLog as the sole record queue and model its actual acknowledgement path. |
| apps/web/src/local, apps/mobile/src/local | **1B.** Separate web and PWA storage namespaces. Coordinate a single uploader per database with Web Locks and notify peers via BroadcastChannel. Exercise tab death, lock loss, blocked upgrades, forced scheduler yields, quota failure and interrupted transactions. Never report a save before durable commit. Test safe recovery or explicitly surface unavailable persistence. |
| ADR 0014 feed and wakeups, packages/api-contract | **1D.** Allocate visible positions in commit order. Test overlapping commits, pagination, deletion tombstones and stale cursor recovery through a consistent snapshot with pending edits reapplied. Use conditional reads for cached lookups. Catch up on acquiring stream leadership and on reconnect. Test a missed notification and polling through Pangolin. |
| apps/mobile/src/session, apps/server/src/auth, ADR 0014 retention | **1C–2.** Use Better Auth cookies on web/PWA and SecureStore for the Android bearer. Verify Google return links and Android App Links. On confirmed session loss, pause all tabs and isolate unsent work for the same membership. Ignore stale session events. Test switching users, sign-out, expiry, revocation and readmission. A network outage alone keeps local work available. |
| apps/mobile/src/platform, packages/adapters/src/blob | **3.** Scope uploads to the membership and match method, path and transfer direction. Resume interrupted photos independently of record replay. Check backup restoration of references and bytes together. |
| ADR 0013, apps/mobile/src/updates and plugins, apps/server/src/http/mobile, mobile-release.yml | **1E and 5.** Integrate the [update policy](../TECHNICAL.md#app-updates) and verify signed APK, OTA, rollback, forced upgrades and installer recovery with unsynced work on a device. |
| apps/mobile/scripts/pwa/service-worker.ts, static mount tests | **1E and 5.** Test an offline cold start, a failed precache and an old open page loading a lazy chunk after promotion. Verify public cache contents exclude all household data. |
| ADR 0013, formal/release, deploy.yml, contraction-soak-sync.yml | **1C onward and 5.** Compare published OpenAPI schemas. Version breaking changes. Snapshot before migration. Expand, dual-write, backfill, switch reads, then stop old writes separately. Require a recorded compatible deployment for at least 24 hours and test eligible rollback builds against migrated PostgreSQL before destructive changes. Routine rollback retains data. Model promotion and rollback with mutants and replay. |
| ci.yml, dependency workflows, mutants.yml, nightly.yml, e2e | **From 1A.** Add dependency policy before install, advisory handling, cache invalidation tests and mutation checks. Add PGlite, PostgreSQL contention, previous-release tests, contract parity, isolated preview journeys, real provider and device tests with the relevant features. Verify each appears in CI and its workspace scripts. |
| apps/server/src/logging, config-contract.ts, worker.ts, formal/outbox | **1C–5.** Validate config at startup. Redact logs, expose readiness and surface failed jobs. Check retry, deduplication and recovery after process death. Verify restoration of data and access to backed-up signing keys before releasing. |

## Adaptations and open choices

- TrueNAS, Compose, PostgreSQL, GHCR and Pangolin replace KvitBit’s hosted infrastructure and preview environments. Run disposable integration environments without production household data. Protect externally reachable endpoints with origin checks, request limits and authorization.
- SQLite and Effect EventLog replace KvitBit’s native AsyncStorage outbox. The approved offline behavior and explicit removal rules govern retention. Decide shared-device mode and any expiry of abandoned queues before enabling automatic deletion. Never silently expire active offline work.
- ADR 0001 is superseded by Effect UI. ADR 0002 targets bot protection. Reassess challenges if public enrollment changes. ADRs 0009–0011 cover notifications, push, digests and webhooks. Household access and conflict decisions need in-app visibility. External notifications, telemetry and quiet hours remain product choices.
- Google sign-in and the household hierarchy define the authentication scope. Additional providers, passkeys, CLI, MCP, public API keys, billing, invoice integrations, tax workflows and legislative checks have no current Namko requirement. Keep the applicable engineering checks independent of those features.

When updating the baseline, diff the ADRs, package and app boundaries, CI jobs, release scripts and formal manifest. For each changed capability, point to a passing Namko check, assign a roadmap gate or document why it does not apply.

See [ADR 0001](adr/0001-local-sync-engine-hardening.md) for the scoped adoption plan covering multi-tab coordination, non-shifting sync UX (adapted from KvitBit ADR 0018), sign-out guards, exponential backoff with wake triggers, and storage failure tests.
