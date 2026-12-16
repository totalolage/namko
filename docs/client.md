# Client sync engine

`packages/core/src/client.ts` is the sync engine shared by the web UI, the PWA and the Android app. It reads from the durable local journal, shows edits right away and syncs with the household server in the background. The UI subscribes to state and sends intents. It never calls the network or storage directly. The server contract is in [api.md](api.md).

## Usage

Every client effect needs an `HttpClient`. Provide `clientHttp`, which uses fetch with `credentials: "include"`, where the UI runs its Effects.

```ts
import { clientHttp, createClient } from "../../packages/core/src/client";

const client = createClient({ origin: "https://namko.example", platform: "web" });
const unsubscribe = client.subscribe((state) => render(state));
const program = Effect.gen(function* () {
  yield* client.start; // local session first, then GET /api/household and the first sync
  yield* client.send({ kind: "add", item: freshId(), name: "Milk", unit: "l", amount: 3 });
  const photo = yield* client.photo({ bytes, type: "image/jpeg" }); // queued apart from the journal
});
// At the UI's run boundary: program.pipe(Effect.provide(clientHttp))
// On teardown: client.stop
```

On Android, pass the SQLite store from `apps/mobile/src/storage.ts`. It is an Effect value, not a function.

```ts
import { openStore } from "../storage";

const client = createClient({ origin, platform: "android", store: openStore });
```

Metro resolves `apps/mobile/src/storage.web.ts` for the Expo web build, which is the PWA. It opens the PWA's IndexedDB database.

### Options

| Option | Default | Purpose |
| --- | --- | --- |
| `origin` | required | Household HTTPS origin. A trailing slash is ignored. |
| `platform` | required | `web`, `pwa` or `android`. Android requires `store`. |
| `store` | IndexedDB `namko-web` or `namko-pwa` | Effect that opens the journal, cursor, session and photo queue. Web and the installed PWA share an origin, so each gets its own database. |
| `events` | `EventSource` with credentials, when present | Opens the SSE stream. Return `Option.none()` to poll only. |
| `pollMs` | 30000 | Pull interval while the stream is closed, and the approval check interval while waiting. |
| `retryMs` | 5000 | Delay before retrying after a network, server or storage failure. |
| `id` | `SecureRandom.uuidV4Unsafe` | Operation and photo ID source, replaceable in tests. |

### API

| Member | Type | Behavior |
| --- | --- | --- |
| `subscribe(listener)` | returns unsubscribe | Calls the listener at once and after every change. |
| `start` | `Effect<void, never, HttpClient>` | Opens the remembered session offline, checks access and syncs. Calling it again restarts and rechecks access. |
| `sync` | `Effect<void, never, HttpClient>` | Outside an active household, rechecks access. Otherwise pushes pending operations, then pulls until caught up. Concurrent calls join one round, which runs once more. Failures appear in state and schedule a retry. |
| `send(intent)` | `Effect<void, ClientError, HttpClient>` | Fails with `not-ready` unless `status` is `ready`, and with `invalid` if the `Operation` schema rejects it. Otherwise it stamps `v`, a fresh `id`, the membership, the current `trip`, `at` and `seen`, records it as pending and starts a background sync. |
| `photo({ bytes, type })` | `Effect<string, ClientError, HttpClient>` | Queues the bytes and returns the photo ID to use as a recipe cover or as an item photo in a recipe line, shopping addition or edit. |
| `logout` | `Effect<void, ClientError>` | Clears the offline session pointer and visible state, preserving unsent edits for the same membership. |
| `stop` | `Effect<void>` | Closes the stream and cancels timers. |

`seen` lists the operations an intent was decided against, scoped so payloads stay bounded per trip. `add` gets the current trip's adds of the same item, `buy` the current trip's buys of the same item, `set` the previous trip's buys of the same item and `finish` the current trip's joins and buys. Other kinds carry no `seen`.

### State

```ts
interface ClientState {
  status: "loading" | "login" | "waiting" | "declined" | "removed" | "ready" | "error";
  membership: string; // "" unless a membership is open
  operations: readonly Operation[]; // confirmed in server order, then pending in local order
  offline: boolean; // the last request failed to reach the server
  pending: number; // operations not yet acknowledged by the server
}
```

Pass `state.operations` to `project` from `list.ts`. Confirmed operations follow server pull order on every device, so the first `resolve` for a conflict in that order wins everywhere.

| Status | Meaning |
| --- | --- |
| `loading` | Checking access, or the membership's first pull has not completed. No household data yet. |
| `ready` | The first pull completed. Edits work offline. |
| `error` | No usable local session: the server is unreachable or the first pull failed. The client retries the household check. Show A7 with a retry. |
| `login` | 401 `signed-out`. Household data is hidden. |
| `waiting` | Access request pending. The client rechecks every `pollMs`. |
| `declined`, `removed` | No access. Local data for the previous membership is gone. |

## Sessions

- A membership opens offline only after its first complete pull, including an empty household. Until then a restart without the server shows `error`.
- A confirmed sign-out (401) clears the offline session pointer and keeps the journal. A later sign-in with the same membership pushes its pending writes. Nothing reopens offline in between.
- A different membership in `GET /api/household`, or a `waiting`, `declined` or `removed` status, deletes the previous membership's journal, cursor and queued photos, including writes that were never sent.
- Every opened or closed session gets a new generation. Event listeners and in-flight rounds from an earlier generation are ignored, so a stale stream or response cannot change the newer session.

## Server contract

| Request | Client handling |
| --- | --- |
| `GET /api/household` | 200 `active` admits the membership. 200 `waiting`, `declined` or `removed` sets that status. 401 signs out. Anything else counts as offline. |
| `POST /api/sync/push` | Sends at most 500 operations in local order. 200 acknowledges the whole batch. 401 signs out. 403 rechecks the household. Anything else retries the same IDs later. |
| `GET /api/sync/pull?membership=&cursor=` | Applies each page and its cursor in one transaction, then pulls again while `more` is true. Errors are handled as for push. |
| `GET /api/sync/events?membership=` | `cursor` prompts a pull. `revoked` rechecks the household. A stream error switches to polling until the stream reopens. |
| `PUT /api/photos/:id?membership=` | 200 or 201 removes the queued bytes. 422 `photo-conflict` drops them with a warning, because a retry cannot succeed. 401 and 403 recheck the household. Anything else waits for the next sync. |

A 400 or 409 on push keeps the batch pending and retries it, which blocks later pushes. Report it, because it indicates a client bug.

## Durability rules

- The journal is the outbox. A local write stays pending until a push response acknowledges it or a pull returns it.
- A lost push response retries the same operation IDs.
- Each pulled page and its cursor commit together. A crash before commit repeats the page, and known IDs move to their server position instead of repeating.
- Photos upload after list changes, one at a time, so a slow upload never holds back a push or pull.

## Storage adapters

`ClientStore` in `packages/core/src/client-store.ts` is the storage contract. Its methods return Effects that fail with `StoreError`. The contract tests in `packages/core/test/client-store-contract.ts` run against every adapter.

| Adapter | File | Notes |
| --- | --- | --- |
| Memory | `packages/core/src/client-store.ts` | Tests only. Not durable. |
| IndexedDB | `packages/core/src/client-indexeddb.ts` | Schema version 1. An open tab closes on `versionchange` so a newer tab can upgrade. A tab that does not close blocks the upgrade, which then fails with `StoreError`. |
| SQLite | `apps/mobile/src/storage-sqlite.ts` | `expo-sqlite`. Migrations follow `PRAGMA user_version`. One connection with a lock and `BEGIN IMMEDIATE` transactions. Tested on `bun:sqlite` through the same async interface. |

Unit tests run the IndexedDB adapter against an in-memory stand-in (`packages/core/test/client-fake-indexeddb.ts`), not a browser. A browser run and on-device verification of the SQLite driver are still outstanding (ROADMAP 1B).
