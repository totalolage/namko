# ADR 0001. Local sync-engine hardening

Status: Accepted

Date: 2026-12-26

Extends the local-first architecture in [TECHNICAL.md](../../TECHNICAL.md) and the KvitBit adoption audit in [docs/kvitbit.md](../kvitbit.md).

## Context

Namko shares one sync engine (`packages/core/src/client.ts` and `packages/core/src/client-engine.ts`) across the web app, the installed PWA, and the Android app. All three platforms persist an append-only journal of household operations behind `ClientStore` (`packages/core/src/client-store.ts`), backed by IndexedDB on web and PWA (`packages/core/src/client-indexeddb.ts`) and SQLite on Android (`apps/mobile/src/storage-sqlite.ts`).

This design is much smaller than KvitBit's entity-cache engine, because Namko projects every screen in memory from one household's operation log (`project(operations)` in `packages/core/src/list.ts`). Even so, comparing Namko's client engine against KvitBit's ADR 0014 and ADR 0018 exposes five concrete reliability and UX gaps:

1. **No multi-tab coordination on web and PWA.** `client-indexeddb.ts` handles `onversionchange` and `onblocked`, but two open tabs for the same origin run independent sync loops, upload overlapping batches, and never notify each other after a local write or pull commit.
2. **Durable `pending` drives transient UI chrome.** `ClientState` exposes only `offline` and raw `pending`. On web, `pendingClosure` (`apps/web/src/present.ts`) checks `pending > 0` without distinguishing a fast online write from a deferred one, so an ordinary online trip closure flashes `<OfflineStatus />` in flow on Home (`apps/web/src/app/home.etsx`) and mutates `TripBar` (`apps/web/src/app/list.etsx`). On mobile, `syncView` (`apps/mobile/src/features/sync/sync.ts`) checks `closedHere && state.offline`, which diverges from web, inserts `<OfflineStrip />` in flow on Home (`apps/mobile/src/features/home/home-screen.tsx`), conditionally inserts `<Note>` inside `ListTop`, and switches `ListScreen` out of `<EmptyList />` (`apps/mobile/src/features/shopping/list-screen.tsx`).
3. **Unchecked sign-out with unsynced writes.** Both web (`ClickedSignOut` in `apps/web/src/app/update-app.ts`) and mobile (`HouseholdScreen` in `apps/mobile/src/features/household/household-screens.tsx`) sign out immediately without telling the user how many operations remain unsynced. Calling `client.logout` runs `leave(engine, "release")`, which clears the offline session pointer and resets `membership` to `""` while keeping the journal on disk, so the device cannot reopen offline until that same account signs back in online. On Android, `signOutAndroid` (`apps/mobile/src/features/session/android-handoff.ts`) also deletes the SecureStore bearer token even while offline, whereas browser sign-out refuses offline.
4. **Flat retry interval and incomplete wake signals.** `client-engine.ts` retries every failure on a flat `retryMs` (default 5 s) timer with no exponential backoff and no jitter. Web listens to `window` `online` (`apps/web/src/client.etsx`), and mobile listens to `online` only on `Platform.OS === "web"` (`apps/mobile/src/features/session/hooks.ts`). Neither platform wakes the engine on foregrounding (`visibilitychange`, `pageshow`, or React Native `AppState`), and Android has no network-reconnect listener.
5. **Thin storage error handling and failure coverage.** `client-indexeddb.ts` wraps every DOM exception in an untyped `StoreError`, omits `References.PreventSchedulerYield` and `durability: "strict"`, locks all three object stores on every transaction, and does not recover from abnormal `onclose` or Safari `UnknownError` and `InvalidStateError` drops. `storage-sqlite.ts` has one `bun:sqlite` crash test, but lacks quota (`SQLITE_FULL`), cancellation-during-statement, schema-drift, error-redaction, and `EXPLAIN QUERY PLAN` cost guards. Its `photos` table has no `membership` index (causing `SCAN photos` on membership lookup and deletion), and its `insertSql` subquery (`MAX(seq) WHERE membership = ?`) traverses every entry for that membership in `operations_order (membership, pending, seq)` because `pending` sits between `membership` and `seq`.

## Decision

Adopt five targeted improvements from KvitBit into Namko's existing journal-based sync engine, without adopting KvitBit's entity cache or query-index architecture.

### 1. Web and PWA multi-tab coordination (`Web Locks` and `BroadcastChannel`)

Introduce a small `ClientCoordination` port in `packages/core/src/client-coordination.ts` injected through `ClientOptions` (defaulting to a browser implementation on `web` and `pwa` and an in-process no-op implementation on `android` and in tests).

- **Separate Web and PWA namespaces.** Web and the installed PWA share an origin, so every browser primitive uses an explicit namespace derived from `platform`:

| Resource | Web (`platform: "web"`) | PWA (`platform: "pwa"`) |
| --- | --- | --- |
| IndexedDB database | `namko-web` | `namko-pwa` |
| Uploader Web Lock | `namko-web:sync:<membership>` | `namko-pwa:sync:<membership>` |
| BroadcastChannel | `namko-web:notices` | `namko-pwa:notices` |

- **Single-uploader leadership and durable reload on takeover.** Before running `pushAll` and `pullAll` inside `round`, the engine requests the exclusive lock `namko-<platform>:sync:<membership>` with `ifAvailable: true` (non-blocking).
  - Once a tab acquires the uploader lock, it reloads the membership's journal from IndexedDB under that lock and refreshes its `Mirror` before reading `active.outbox()` or `active.cursor`. This guarantees that if a previous tab died after committing to IndexedDB and before posting its `BroadcastChannel` notice, or if a notice was missed, the new leader still pushes every committed operation and pulls from the latest durable cursor.
  - If another tab holds the lock, this tab skips the HTTP round and remains a follower. It still subscribes to `BroadcastChannel` notices and reloads its `Mirror` from IndexedDB when the leader commits.
  - Because `EventSource` connections also duplicate server load across tabs, only the tab holding an exclusive foreground stream lock (`namko-<platform>:events:<membership>`, acquired only while visible and released on `pagehide` or `visibilitychange` to `hidden`) opens `/api/sync/events`. Followers fall back to the periodic `pollMs` check only if no leader heartbeat or notice arrives within 45 s.
- **Contentless cross-tab notices.** After any durable IndexedDB commit (`record`, `acknowledge`, `apply`, `remember`, `release`, `forget`), the writing tab posts a small validated message on `BroadcastChannel`: `{ kind: "journal" | "session" | "logout", membership, generation }`. The channel carries notices, never operation payloads or credentials.
  - On receiving a `"journal"` notice for the open membership, a peer tab reloads the journal from IndexedDB in one `readonly` transaction, swaps its `Mirror`, and emits the updated `ClientState`. If the peer is currently the uploader or no uploader is active and `pending > 0`, it signals `"sync"`.
  - On receiving a `"logout"` or `"session"` notice, peer tabs run `refresh` (or transition to `"login"` on `"logout"`) so a sign-out or membership switch in one tab takes effect immediately across all tabs in the same namespace.
- **Tab death, lock loss, and missing Web Locks.**
  - When a tab crashes or closes, the browser releases its Web Lock automatically. Any waiting or waking peer acquires the lock on its next write, reconnect, foreground wake, or `pollMs` tick and resumes pushing pending operations from the shared IndexedDB journal.
  - If a lock request rejects or `navigator.locks` is unavailable (for example, restricted webviews or older environments), `ClientCoordination` reports `locksAvailable: false`. Unlike KvitBit's strict `If-Match` outbox, Namko's operations carry stable UUIDs and idempotent server replay (`POST /api/sync/push` deduplicates by operation ID). The engine can therefore fall back safely to single-tab uncoordinated syncing while logging a warning, rather than disabling offline writes.
  - Lock acquisition uses `Effect.uninterruptibleMask` around a held-lock promise so interrupting a sync fiber between grant and body can never leak the lock.

**Affected files:** `packages/core/src/client-coordination.ts` (new), `packages/core/src/client-engine.ts`, `packages/core/src/client.ts`, `packages/core/src/client-indexeddb.ts`, `apps/web/src/local/household.ts`, `apps/mobile/src/features/session/app-session.ts`.

### 2. Non-shifting sync UX (`awaited` lease, adapted from KvitBit ADR 0018)

Separate durable outbox accounting from user-facing sync status using exact engine causality instead of wall-clock reveal timers.

- **In-memory `awaited` lease in `Engine`.** Add `awaited: Map<string, number>` (operation ID to active wait reference count, in memory only, cleared on `leave` and `stop`).
  - When `Client.send` persists a new operation to `ClientStore`:
    - If `!engine.state.offline` and `coordination.online` is true, increment `awaited` for `operation.id` before calling `publish(engine)`, then fork an engine-owned bounded wait fiber (`INTERACTIVE_WAIT = 10_000 ms`).
    - The wait fiber triggers `sync(engine)` and waits for the operation's actual outcome rather than exiting early when a follower skips a busy round: it completes as soon as `operation.id` leaves `Mirror`'s pending set (via this tab's own `acknowledge`/`apply` or via a peer `"journal"` reload), or when this tab observes an offline/sync failure, hits `INTERACTIVE_WAIT`, or leaves the session. `Effect.ensuring` releases `awaited` on every exit and emits `ClientState` locally without posting a `BroadcastChannel` notice.
    - If the client is already known offline (`engine.state.offline` or `!coordination.online`), do not insert into `awaited`. The operation becomes `deferred` at 0 ms with no artificial delay.
  - Operations recovered from disk on cold start are never in `awaited`, so crash-recovered unsynced work is `deferred` immediately.
  - **Accepted cross-tab tradeoff.** Because `awaited` stays tab-local, a second open web tab receiving a `"journal"` notice counts the originating tab's in-flight write as `deferred` for one round trip in its reserved shell indicator, with zero layout shift.
- **State shape in `ClientState`.** Keep `pending: number` as the exact durable count of unacknowledged operations (used for sign-out consent and tests). Add:
  - `deferred: number`: the count of pending operations whose ID is not in `awaited` (invariant: `0 <= deferred <= pending`).
  - `deferredClosure: boolean`: true only when a `finish` operation for `trip - 1` (owned by the active membership) is pending and not in `awaited`.
- **Non-shifting surfaces on Web and Mobile.**
  - **Invariant L1 (reserved shell slot).** Transport state never mounts, unmounts, or resizes an in-flow banner above primary page content.
  - **Web (`apps/web/src/app/App.etsx`, `apps/web/src/app/home.etsx`, `apps/web/src/app/list.etsx`, `apps/web/src/present.ts`, `apps/web/src/household.ts`).**
    - Add a fixed-height, always-mounted sync indicator slot in the `<header>` right track of `App.etsx` (which already uses `sm:grid-cols-[1fr_auto_1fr]`). When `deferred === 0 && !offline`, the slot stays mounted and visually quiet (`aria-hidden` or empty status) so sibling alignment never shifts. When `deferred > 0` or `offline`, it shows the compact offline or deferred count badge.
    - Drive `pendingClosure` notices from `client.deferredClosure` rather than raw `pending > 0`, and render the trip-closure notice inside an existing reserved status region instead of inserting `<OfflineStatus />` above Home content.
  - **Mobile (`apps/mobile/src/features/sync/sync.ts`, `apps/mobile/src/features/home/home-screen.tsx`, `apps/mobile/src/features/shopping/list-screen.tsx`, `apps/mobile/src/features/session/household-shell.tsx`, `apps/mobile/src/ui/layout.tsx`).**
    - Drive `SyncView.pendingClosure` from `state.deferredClosure` so Web and Mobile follow the exact same causality rule.
    - Reserve a fixed sync status badge slot in `Header` (`apps/mobile/src/ui/layout.tsx`) or on the Household navigation entry so `deferred > 0` and `offline` never shift Home or Shopping List scroll offsets. Remove the in-flow `<OfflineStrip />` insertion above Home content (`home-screen.tsx`).
    - In `ListScreen` (`apps/mobile/src/features/shopping/list-screen.tsx`), remove the conditional `<Note>` mounted inside `Notices` in `ListTop` for `sync.pendingClosure`, and stop gating the `<EmptyList />` branch on `!sync.pendingClosure`. Both changes ensure that closing the last trip item never shifts the list header or flips the entire empty-state screen when transport state changes.

**Affected files:** `packages/core/src/client-engine.ts`, `packages/core/src/client.ts`, `apps/web/src/household.ts`, `apps/web/src/present.ts`, `apps/web/src/app/App.etsx`, `apps/web/src/app/home.etsx`, `apps/web/src/app/home.ts`, `apps/web/src/app/list.etsx`, `apps/mobile/src/features/sync/sync.ts`, `apps/mobile/src/features/home/home-screen.tsx`, `apps/mobile/src/features/shopping/list-screen.tsx`, `apps/mobile/src/features/session/household-shell.tsx`, `apps/mobile/src/ui/layout.tsx`.

### 3. Sign-out guard when `pending > 0`

Require explicit user confirmation showing the exact durable `pending` operation count before signing out whenever `pending > 0`, on both Web and Mobile.

- **Exact sign-out semantics in Namko.**
  - Calling `client.logout` invokes `leave(engine, "release")`, which clears the offline session pointer (`store.release`) and sets `engine.state.membership = ""` while keeping the membership's journal on disk. Because `membership` is cleared, a subsequent sign-in by a different account takes `admit`'s `"switch"` branch rather than `"forget"`. `store.forget` deletes a membership's journal only when replacing an active membership directly (`current !== "" && membership !== current`) or when `GET /api/household` returns `"waiting"`, `"declined"`, or `"removed"`.
  - **Browser (Web and PWA):** `apps/web/src/local/household.ts` and `apps/mobile/src/features/session/auth.ts` call `POST /api/auth/sign-out` first and refuse sign-out while offline, leaving the active session intact.
  - **Android:** `signOutAndroid` (`apps/mobile/src/features/session/android-handoff.ts`) ignores network failures on `POST /api/auth/sign-out`, removes the SecureStore bearer token (`forgetAndroidSession`) even while offline, and then runs `host.logout` (`store.release`).
  - Guarding sign-out when `pending > 0` protects users from locking themselves out of offline access to unsynced edits (and on Android, from discarding their local bearer token while offline when they cannot immediately sign back in to upload those edits).
- **Durable cross-tab count, tokenized write fencing across sign-out, and reconfirmation on change.**
  - Track a durable monotonic `sessionEpoch` in `ClientStore`'s `meta` or `session` table (incremented on every `remember` / `admit` of a new sign-in). Add a `pendingCount` query and an attempt-scoped `beginSignOut(expectedPending)` / `cancelSignOut(attemptId)` / `finishSignOut(attemptId)` flow on `Client`, backed by a durable `signingOut` lease record `{ attemptId, membership, sessionEpoch, expiresAt }` (plus an exclusive `namko-<platform>:signout:<membership>` Web Lock held across the attempt when Web Locks are available) so no local write, competing sign-out, or peer startup can slip past the confirmed count, and confirmed revocation always isolates the revoked session offline:
    1. Before opening the dialog, read `durablePending` directly from `ClientStore` (not only the tab's in-memory `Mirror`).
    2. When `durablePending === 0`, enter the sign-out fence with `expectedPending = 0`. When `durablePending > 0`, open a confirmation dialog showing the exact count in Czech and Ukrainian (for example, `Máte ${count} neodeslaných změn...` / `У вас є ${count} невідправлених змін...`), explaining accurately that signing out keeps the edits on this device but locks offline access until this same account signs back in online (and on Android, removes the local sign-in token immediately even offline). If the user cancels, stay signed in with the session and journal untouched.
    3. On confirmation (or immediately when `durablePending === 0`), run `beginSignOut(expectedPending)`: when Web Locks are available, acquire `namko-<platform>:signout:<membership>` with `ifAvailable: true` (if busy, reject as sign-out already in progress). Then inside one atomic `readwrite` transaction (which also serializes competing sign-outs when Web Locks are absent):
       - If an existing `signingOut` record is present and unexpired (`now < existing.expiresAt`, or its Web Lock is held), reject as sign-out already in progress without overwriting it.
       - Re-read `durablePending` and `sessionEpoch`. If `durablePending !== expectedPending` (whether `0 -> >0` or a changed positive count such as `1 -> 2`), leave the fence unset, release the sign-out lock, abort sign-out, update the dialog with the new exact count, and require renewed confirmation.
       - Otherwise mint a fresh `attemptId`, write `{ attemptId, membership, sessionEpoch, expiresAt: now + SIGN_OUT_LEASE_MS }` (bounded to the sign-out POST timeout, for example 30 s) in that same transaction, broadcast a `"session"` notice on `BroadcastChannel` so peer tabs pause `Client.send`, and return `{ attemptId, sessionEpoch }`.
    4. While a `signingOut` record is present, every `store.record` checks it inside its `readwrite` transaction (`acknowledge` and `apply` remain allowed so in-flight uploads can still settle and lower `durablePending`). When Web Locks are available, or when `now < stored.expiresAt`, `store.record` fails closed (mapped to `ClientError("not-ready")`), blocking concurrent autosaves, stale writers, and peer tabs without holding any storage transaction open across network I/O. When Web Locks are unavailable and `now >= stored.expiresAt`, `store.record` atomically deletes the expired `signingOut` record in that same transaction before admitting the operation so the retired attempt cannot complete as a live fence.
    5. Run `POST /api/auth/sign-out` (outside any storage transaction, with an HTTP timeout strictly shorter than `SIGN_OUT_LEASE_MS`).
       - On confirmed revocation (2xx from `POST /api/auth/sign-out`, or on Android where `signOutAndroid` deletes the SecureStore token even offline), run `finishSignOut({ attemptId, sessionEpoch })` inside one `readwrite` transaction:
         - Because `acknowledge` or `apply` during the POST can only lower `durablePending`, `finishSignOut` does not reject on a lower pending count.
         - If `stored.attemptId === attemptId` and (`locksAvailable || now < stored.expiresAt`), clear the fence, release `store.session` if `storedSessionEpoch === sessionEpoch`, release the sign-out Web Lock, and broadcast `"logout"`.
         - If the lease expired or was retired by a peer write without Web Locks, `finishSignOut` returns `"expired"` (never treating the attempt as an unexpired consented finish), **and still enforces durable session isolation for the confirmed server revocation**: inside that same transaction, if `storedSessionEpoch === sessionEpoch` (no newer sign-in has replaced it), release `store.session` while keeping every journal operation (including any post-expiry peer write) intact on disk, remove only a matching `attemptId` record if still present, and broadcast `"logout"` so the revoked session cannot reopen offline on restart and the user is prompted to sign back in to sync. If `storedSessionEpoch > sessionEpoch`, leave the newer session untouched.
       - If browser `POST /api/auth/sign-out` fails offline or times out (revocation not confirmed), abort the request, run `cancelSignOut(attemptId)` (clearing the fence only when `stored.attemptId === attemptId`), release the sign-out Web Lock, broadcast `"session"` to resume peer tabs, and surface the offline refusal without releasing the session.
    6. **Peer startup and crash recovery.** A starting tab (`start` / `admit`) never clears a live `signingOut` fence unconditionally. On Web and PWA with Web Locks, `start` clears a stale fence only if acquiring `namko-<platform>:signout:<membership>` (`ifAvailable: true`) succeeds, proving the owning tab exited or crashed. Without Web Locks, `start` clears a `signingOut` record only after `now >= stored.expiresAt` (while Android's single-process cold start can clear its own prior-process record on boot). While a peer's fence is live, the newly started tab keeps writes fenced until the owner finishes, cancels, or its lock or lease expires.
- **Web and Mobile parity.**
  - **Web:** Add `signOutConfirm: number | null` (storing the confirmed count) to `AppModel` (`apps/web/src/app/model.ts`), messages `ConfirmedSignOut` and `CancelledSignOut` in `apps/web/src/app/messages.ts`, durable-count interception in `ClickedSignOut` and `ConfirmedSignOut` (`apps/web/src/app/update-app.ts`), and a `<Dialog>` in `apps/web/src/app/household.etsx` (matching the existing `RemoveDialog` pattern).
  - **Mobile:** Add a `confirmSignOut` helper in `apps/mobile/src/features/session/confirm-sign-out.ts` wired into `HouseholdScreen` (`apps/mobile/src/features/household/household-screens.tsx`) using `Alert.alert` on Android and a matching confirmation dialog on PWA web, reading and revalidating the durable count through `host`.

**Affected files:** `packages/core/src/client.ts`, `packages/core/src/client-engine.ts`, `packages/core/src/client-store.ts`, `packages/core/src/client-indexeddb.ts`, `apps/mobile/src/storage-sqlite.ts`, `apps/web/src/app/model.ts`, `apps/web/src/app/messages.ts`, `apps/web/src/app/update-app.ts`, `apps/web/src/app/household.etsx`, `apps/mobile/src/features/session/host.ts`, `apps/mobile/src/features/session/confirm-sign-out.ts` (new), `apps/mobile/src/features/household/household-screens.tsx`.

### 4. Capped exponential backoff with jitter and immediate foreground and reconnect wake

Replace the flat `retryMs` retry loop in `packages/core/src/client-engine.ts` with capped exponential backoff with jitter, and add immediate wake triggers for reconnect and foregrounding on every platform.

- **Backoff schedule.** Add pure backoff state on `Engine`: `failures: number`.
  - **Reset rules (preserving escalation on failed initial pulls).** An unfinished initial pull retries through `"refresh"` (`refresh` -> `admit` -> `sync` -> `pullAll`). If `GET /api/household` returns 200 `active` while `GET /api/sync/pull` keeps failing, resetting `failures` inside `refresh` would pin the retry delay at `retryBaseMs` forever. Reset `engine.failures = 0` only when:
    1. A sync round completes and reaches `settle` (both `pushAll` and `pullAll` succeeded).
    2. `refresh` transitions to a non-retryable access state (`login`, `declined`, `removed`, `incompatible`) or `leave` closes the session.
    3. An explicit `wake` signal arrives (reconnect or foreground).
  - Do not reset `engine.failures` when `refresh` returns `member` before `pullAll` settles.
  - Formula: `delayMs(failures) = min(baseMs * 2^failures, maxMs)` with equal jitter `0.5 * delayMs + random * 0.5 * delayMs`, which spreads reconnect storms while avoiding near-zero delays after 503 responses on mobile.
  - Defaults: `retryBaseMs = 1_000`, `retryMaxMs = 60_000` (keep `retryMs` as an optional override in `ClientOptions` that sets `retryBaseMs` so existing tests that pass small `retryMs` stay fast and deterministic; also accept an optional `jitter?: Effect.Effect<number>` returning `[0, 1)` so unit tests can pin exact delays without flakiness).
  - Cap `failures` (for example at 10) so `2 ** failures` never overflows.
- **Immediate wake triggers without overlapping rounds.** Add a `wake` method on `Client` (or a `"wake"` signal in `Engine`) that:
  1. Resets `engine.failures = 0`.
  2. Cancels any pending retry `engine.timer` (`interrupt(engine.timer)`).
  3. Reconnects `EventSource` if `engine.state.status === "ready"` and `!engine.streaming`.
  4. Triggers `sync(engine)` (or `refresh(engine)` followed by `sync(engine)` if `status === "error"` or `"waiting"`).
  - Because `sync(engine)` already coalesces concurrent calls via `engine.running` and `engine.again`, a burst of `online` plus `visibilitychange` plus `AppState` events can never run two overlapping push or pull rounds.
- **Platform wiring.**
  - **Web (`apps/web/src/client.etsx` and `apps/web/src/local/household.ts`):** Wire `window` `"online"`, `document` `"visibilitychange"` (when `visibilityState === "visible"`), and `window` `"pageshow"` to `client.wake` (instead of calling `client.sync` only on `"online"`).
  - **Mobile PWA (`apps/mobile/src/features/session/hooks.ts`):** Same browser listeners when `Platform.OS === "web"`.
  - **Android (`apps/mobile/src/features/session/hooks.ts`):**
    - Subscribe to `AppState.addEventListener("change", ...)` and call `host.wake` on transition from `"background"` or `"inactive"` to `"active"`.
    - Add `expo-network` (check dependency policy first per `AGENTS.md` and `TECHNICAL.md`) and subscribe to `Network.addNetworkStateListener` to call `host.wake` on offline-to-online transitions (`previous === false && reachable(next)`), mirroring KvitBit's `apps/mobile/src/local/coordination.ts`.

**Affected files:** `packages/core/src/client-engine.ts`, `packages/core/src/client.ts`, `apps/web/src/client.etsx`, `apps/web/src/local/household.ts`, `apps/mobile/src/features/session/host.ts`, `apps/mobile/src/features/session/hooks.ts`, `apps/mobile/package.json` (for `expo-network`).

### 5. Storage failure hardening and recovery tests

Audit and harden both `packages/core/src/client-indexeddb.ts` and `apps/mobile/src/storage-sqlite.ts`, then expand the test suites to match KvitBit's failure and cost coverage.

#### IndexedDB (`packages/core/src/client-indexeddb.ts`)

| Gap found in audit | Required hardening |
| --- | --- |
| Every error collapses into `StoreError { cause }` | Add a typed `reason` tag on `StoreError`: `"quota" | "version-changed" | "unavailable" | "aborted"`. Map `QuotaExceededError` to `"quota"`, `VersionError` to `"version-changed"`, and `InvalidStateError` or `UnknownError` (Safari background eviction) to an internal reopen attempt before `"unavailable"`. |
| `transact` runs without `PreventSchedulerYield` or `durability` | Wrap `transact` in `Effect.provideService(References.PreventSchedulerYield, true)` and pass `{ durability: "strict" }` for `readwrite` transactions (when supported by the factory). |
| `db.transaction(stores, mode)` locks all 3 stores every time | Scope each transaction to only the stores it touches (`[meta]`, `[operations, meta]`, `[photos]`, or all three only for `forget`). |
| No `onclose` or abnormal-close recovery | Track handle state behind a `Semaphore(1)` (matching KvitBit's `connection.ts`). On `onclose`, `InvalidStateError`, or `UnknownError`, drop the dead handle and retry opening up to 3 times with short exponential backoff (25 ms base). On `onversionchange`, close synchronously and mark the store read-only (`reason: "version-changed"`) so the UI prompts a reload. |
| `StoreError` can leak raw payload strings in driver messages | Sanitize error messages so operation bodies and photo metadata never appear in logs or UI notices. |

#### SQLite (`apps/mobile/src/storage-sqlite.ts`)

| Gap found in audit | Required hardening |
| --- | --- |
| `photos` membership queries run `SCAN photos` | Add `CREATE INDEX photos_membership ON photos (membership)` in migration 2 so `SELECT ... FROM photos WHERE membership = ?` and `DELETE FROM photos WHERE membership = ?` use `SEARCH photos USING INDEX photos_membership (membership=?)`. |
| `insertSql` subquery `MAX(seq) WHERE membership = ?` traverses all membership rows | `operations_order (membership, pending, seq)` already makes SQLite report `SEARCH operations USING COVERING INDEX operations_order (membership=?)`, but it still traverses every row for that membership because `pending` sits between `membership` and `seq`. Add `CREATE INDEX operations_membership_seq ON operations (membership, seq)` in migration 2 so `MAX(seq)` resolves with a single bounded B-tree seek on `operations_membership_seq`. |
| `Sql.transaction` does not guard against an open handle outliving a newer `user_version` or payload leakage | Classify `SQLITE_FULL` ("database or disk is full") as `StoreError` with `reason: "quota"`, sanitize driver error text, and verify `PRAGMA user_version <= migrations.length` on open (rejecting future versions as `"version-changed"` without modifying the database). |
| Interrupting a fiber mid-statement can race `ROLLBACK` | Drain the in-flight statement promise before executing `ROLLBACK` inside `uninterruptible` release, matching KvitBit's `sqlite.test.ts` cancellation test. |

#### Failure and cost test suite to add

- **IndexedDB (`packages/core/test/client-store.test.ts` and `packages/core/test/client-fake-indexeddb.ts`):**
  - `StorageQuota` on `record`, `apply`, and `queuePhoto` leaves prior journal entries, cursor, and pending IDs intact.
  - Forced scheduler yields (`MaxOpsBeforeYield = 1`) during concurrent `record`, `acknowledge`, and `apply` calls lose no write and never abort with `TransactionInactiveError`.
  - Blocked upgrade (`onblocked`), `onversionchange` synchronous close and read-only transition, `VersionError` from an older bundle, and abnormal `onclose` plus Safari `UnknownError`/`InvalidStateError` reopen.
  - Interrupted `apply` and `acknowledge` transactions leave cursor and pending state at the last committed boundary.
- **SQLite (`apps/mobile/src/storage-sqlite.test.ts` and new `apps/mobile/src/storage-sqlite-cost.test.ts`):**
  - Real SQLite page limit (`PRAGMA max_page_count`) triggers `reason: "quota"` on `record` and `apply` without corrupting prior rows or cursor.
  - Cancellation during an in-flight statement drains before `ROLLBACK` and releases the `Semaphore(1)` permit.
  - Interrupted schema migration rolls back `PRAGMA user_version` and retries cleanly on reopen.
  - Future or malformed database (`user_version > migrations.length`) fails with `"version-changed"` while preserving existing rows untouched.
  - Driver error redaction: private operation payloads never leak into `StoreError` messages.
  - Cost and performance guard: run `EXPLAIN QUERY PLAN` across every query in `storage-sqlite.ts` and assert zero `SCAN` plans (except `session`, which has at most one row), verify `photos_membership` is used for `photos` membership lookups and deletes, verify `operations_membership_seq` is selected for the `MAX(seq)` subquery (rather than relying on the generic `SEARCH` label that `operations_order` already prints), and assert bounded row-write counts for `record`, `acknowledge`, and `apply`.

**Affected files:** `packages/core/src/client-store.ts`, `packages/core/src/client-indexeddb.ts`, `packages/core/test/client-fake-indexeddb.ts`, `packages/core/test/client-store.test.ts`, `apps/mobile/src/storage-sqlite.ts`, `apps/mobile/src/storage-sqlite.test.ts`, `apps/mobile/src/storage-sqlite-cost.test.ts` (new).

## Non-goals and alternatives rejected

Namko deliberately keeps its append-only operation log (`ClientStore` + `Mirror` + pure `project(operations)`) and rejects the entity-cache half of KvitBit's ADR 0014 and ADR 0018:

- **No entity cache, `CachePlanner`, or `CollectionProgress`.** KvitBit manages thousands of invoices, contacts, expenses, and templates across paginated workspaces, where server-owned VAT, gapless numbering, and `If-Match` revisions require a separate confirmed-record cache and cursor-tagged invalidation. Namko stores one household's recipes, meal plan, and shopping trips as a compact operation log projected deterministically in memory. Adding a second confirmed-entity store would duplicate truth and reintroduce projection drift.
- **No atomic outbox-plus-cache `ScopeStorage.settle` or `OverlayMonotone`.** In KvitBit, `B -> A -> B` flashes happen because the outbox and the entity cache commit separately. In Namko, the journal is the outbox: `acknowledge` flips `pending` from `true` to `false` on the same row, and `apply` upserts confirmed operations and advances the cursor in one transaction. There is no second cache store to race with.
- **No `confirms` write-through on online mutations.** Namko's household mutations (shopping, recipes, meals, units) already flow through `Client.send` into the journal. Online-only endpoints (`apps/web/src/local/household.ts`, membership directory, invitations, AI settings) are rare administrative actions that reload directly from the server and do not warrant a policy-driven write-through interceptor.
- **No paginated local query indexes or `SavedView` store.** All household data for an active membership lives in `state.operations` and is projected synchronously. Building SQLite or IndexedDB secondary query indexes for list filters would add schema surface with zero user benefit.
- **No wall-clock reveal timers (such as a 600 ms delay before showing pending state).** A timer delays honest offline feedback when the engine already knows it is offline at 0 ms, still flashes on 700–1500 ms mobile requests, breaks on clock jumps, and mixes presentation timing into `packages/core`. The `awaited` lease achieves zero flash with exact causality.
- **No `Clear-Site-Data: "storage"` on sign-out.** Clearing origin storage blindly would wipe unsynced journals for both the web app and the installed PWA on the same origin without user consent.

## Verification and formal obligations

Every item touches files guarded by `sync.model` and `protocol.replay` in `formal/manifest.json` (`packages/core/src/client-store.ts`, `packages/core/src/client.ts`, `packages/core/src/client-engine.ts`, `packages/core/src/client-indexeddb.ts`, `apps/mobile/src/storage-sqlite.ts`).

1. **Formal protocol checks (`.agents/skills/verify-protocol/SKILL.md`).**
   - Run `bun run verify:formal` and `bun test packages/core/test apps/server/test formal/protocol` on every PR that touches guarded files.
   - Because none of the five items weakens `CommittedBeforeAck` or `DurableBeforeCursor`, `formal/protocol/Sync.tla` stays valid as-is. Document correspondence in `.agents/skills/verify-protocol/SKILL.md` and update `formal/manifest.json` digests in a separate commit from product code (per `AGENTS.md` and `/maintain-formal-verification-skill`).
   - Extend `formal/protocol/boundaries.replay.test.ts` (or `packages/core/test/client.test.ts`, which is part of `protocol.replay`) with deterministic replay scenarios for:
     - Multi-tab leader handoff after tab death and missed `BroadcastChannel` notifications (verifying durable reload under lock before `pushAll`/`pullAll` without dropping or duplicating pending operations).
     - `awaited` lease release across fast success, follower-originated writes during skipped rounds, offline send, timeout, and session switch (`0 <= deferred <= pending`).
     - Backoff escalation across repeated initial-pull failures when `GET /api/household` succeeds, reset on `settle` and `wake`, and coalescing of simultaneous `wake` signals into one round.
2. **Storage contract and failure tests.**
   - Run the shared `storeContract` (`packages/core/test/client-store-contract.ts`) plus the new IndexedDB and SQLite failure and cost tests.
   - Verify real browser IndexedDB, Web Locks, and `BroadcastChannel` behavior in a Playwright two-tab test (covering tab-to-tab propagation, missed-notice recovery, and leader takeover on tab close).
3. **Web and Mobile UI parity tests.**
   - Verify non-shifting layout stability on both Web (Effect UI update and view tests for Home and List) and Mobile (React Native component tests for `HomeScreen` and `ListScreen`, including `ListTop` and `<EmptyList />` stability) across idle, fast online tap, offline tap, and slow tap (>10 s) states.
   - Verify sign-out guard with `pending === 0`, `pending > 0` cancel, `pending > 0` confirm, `pending` changing from `0` to `> 0`, and `pending` changing between positive counts (for example `1` to `2` across tabs) before confirmation on both Web and Mobile, plus Android offline token removal vs browser offline refusal.
   - Verify write-during-POST fencing in a two-tab test (and single-tab / missing-Web-Locks variants): pause `POST /api/auth/sign-out` after final validation and test (a) a concurrent `Client.send` / `store.record` from the same tab or a stale peer tab fails closed instead of committing an unconfirmed operation, (b) an in-flight `pushAll` acknowledgement during the POST lowers `durablePending` without blocking `finishSignOut`, and an offline restart afterwards opens to `"login"` rather than `"ready"`, (c) a competing `beginSignOut` from a second tab is rejected and cannot cancel or complete the owning `attemptId`'s fence, (d) a peer tab calling `start` during the paused POST does not clear the live fence (with or without Web Locks), (e) without Web Locks, a stale peer tab calling `store.record` after `expiresAt` (without `start`) atomically retires the expired fence before admitting the write, and a delayed `finishSignOut` after confirmed revocation returns `"expired"` while still isolating `attempt.sessionEpoch` offline (preserving the peer's journal write and never releasing a newer `sessionEpoch`), and (f) an offline browser POST failure clears only the owning `attemptId`'s fence so subsequent writes succeed, while crash recovery clears the fence only after lock release or lease expiry.
4. **Repository gates.**
   - Run `bun run check:changed` (Biome, GritQL, Effect diagnostics, ETSX lint, import cycles, Knip, static complexity <= 15, CRAP <= 30, tests, and coverage) on every PR.

## Rollout sequence

Deliver the five improvements as five small, independently verifiable PRs in dependency order:

1. **PR 1: Storage error typing, hardening, and failure/cost tests (Item 5).**
   - Add typed `StoreError` reasons, IndexedDB `PreventSchedulerYield`, `durability: "strict"`, scoped store locks, and `onclose` reopen recovery.
   - Add SQLite migration 2 (`operations_membership_seq` and `photos_membership`), quota classification, cancellation drain, error redaction, and `storage-sqlite-cost.test.ts`.
   - Zero UI changes; establishes durable storage guarantees before adding cross-tab writers.
2. **PR 2: Capped exponential backoff with jitter and `wake` triggers (Item 4).**
   - Replace flat `retryMs` in `client-engine.ts`, add `client.wake`, and wire `online`, `visibilitychange`, `pageshow`, `AppState`, and `expo-network` (Android).
   - Independent of UI chrome; immediately improves battery, reconnect speed, and server load.
3. **PR 3: Web and PWA multi-tab coordination (Item 1).**
   - Add `ClientCoordination` with `Web Locks` single-uploader and SSE leadership plus `BroadcastChannel` contentless notices, namespaced for `namko-web` and `namko-pwa`.
   - Depends on PR 1 (safe concurrent IndexedDB transactions) and PR 2 (clean wake on leader handoff).
4. **PR 4: Sign-out guard when `pending > 0` (Item 3).**
   - Add confirmation dialogs showing the exact durable `pending` count on both Web and Mobile.
   - Ship before PR 5 so removing in-flow pending banners never leaves users without a safety net on sign-out.
5. **PR 5: Non-shifting sync UX with `awaited` lease (Item 2).**
   - Add `awaited`, `deferred`, and `deferredClosure` to `ClientEngine` and `ClientState`.
   - Replace in-flow `<OfflineStatus />` and `<OfflineStrip />` banners with reserved shell sync slots on Web and Mobile.
6. **Follow-up digest commit (after each PR touching guarded files, or paired per PR as a separate commit).**
   - Run `/maintain-formal-verification-skill`, update `formal/manifest.json` digests, and record correspondence in `.agents/skills/verify-protocol/SKILL.md`.
