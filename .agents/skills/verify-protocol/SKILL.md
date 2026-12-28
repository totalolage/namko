---
name: verify-protocol
description: Check client and server sync, membership changes and release promotion before changing durable boundaries.
---

Run Bun 1.4.2 with Java 17 and `bun run verify:formal`. Read TLC outcomes with /statechart. Use `bun test packages/core/test apps/server/test formal/protocol` for implementation evidence. See formal/manifest.json for covered files, bounds and digests.

Sync.push commits before acknowledging. ClientStore.apply saves a page and cursor together. A lost reply or crash discards only volatile state. EarlyAck and EarlyCursor must violate the corresponding invariant or the model cannot detect lost edits. Replay also checks that repeated event stream errors leave a queued upload retry in place. TLC does not model timer progress. The writer and reader are separate and have one outstanding request each.

Access models an edit queued in generation one, removal and readmission under generation two. Reuse must allow a stale write. Overwrite must change a previously accepted decision. Check the household transaction lock, requireMember and unique resolution record against these transitions. The model abstracts the membership tree and assumes transaction serialization.

Release models staging and verifying before promotion and selecting a rollback only for its matching runtime. SkipCheck and CrossRuntime must each fail. It abstracts signatures to a successful verification and one active channel. It does not check the cryptography or prove an APK will install.

For unexpected traces, reproduce each transition in the corresponding service. Correct an impossible abstraction or fix the implementation, then rerun the failing control and baseline. Follow /maintain-formal-verification-skill for drift. Update the sync commit in the manifest only after reviewing the new correspondence.

At ab75353 `protocol.replay` remains in sync: only a `buy` fixture in `packages/core/test/client.test.ts` changed to a positive amount (`1 ks`) to match the stricter `buy.amount` schema; no sync, access or release boundary implementations changed.

At 33e4ba7 `sync.model`, `access.model` and `protocol.replay` remain in sync: `Client.send` and `Sync.push` validate new writes against `NewOperation` (returning HTTP 426 `UpgradeRequired` for legacy unmeasured buys before `Sync.commit`), and `Client` pauses sync into `status: "incompatible"` without clearing local storage on 426, undecodable 200 responses, or local storage `SchemaError`. Incompatibility handling is covered in `packages/core/test/client.test.ts` and `apps/server/test/sync.test.ts`.

After 316ff18 the sync model and protocol replay remain in sync. The server checks packSizes=1 before delivering a page with buy.pack. No commit, acknowledgement or cursor transition changed. The bounded model omits client versions. packages/core/test/unit-pull.test.ts checks the capability and apps/server/test/sync.test.ts checks an older reader can fetch an ordinary page, receives 426 on the sized purchase and resumes at that cursor after upgrading.

At 4c99d73 `sync.model` remains in sync and `protocol.replay` is updated: ADR 0001 adds Web Locks and BroadcastChannel multi-tab leadership with durable reload under lock, an in-memory `awaited` lease separating `deferred` and `deferredClosure` from durable `pending`, capped exponential backoff with equal jitter and `wake`, attempt-scoped `signingOut` fencing with monotonic `sessionEpoch`, and IndexedDB/SQLite failure hardening. None of these weaken `CommittedBeforeAck` or `DurableBeforeCursor`. `formal/protocol/boundaries.replay.test.ts` and `packages/core/test/client.test.ts` add deterministic replay coverage for revocation after lease retirement, multi-tab takeover and missed notices, follower-originated `awaited` leases, backoff escalation across initial-pull failures, and fenced sign-out.

At f003bf1 `sync.model` remains in sync and `protocol.replay` is updated: `admit` checks durable `store.session` before deciding `"forget"` vs `"switch"`, `beginSignOut` validates remembered membership atomically (`{ kind: "stale" }`), Web Locks omits `signal` when `ifAvailable: true`, foreground SSE leadership fans out `"enrichment"` events, and `version-changed` routes to `status: "incompatible"`. `packages/core/test/client.test.ts` covers all five additions.

At 0d63edf `sync.model` remains in sync and `protocol.replay` is updated: `refresh` checks durable `store.session` before `"forget"` on `waiting`/`declined`/`removed`, `beginSignOut` validates durable `expectedSessionEpoch` atomically across all stores, stale `beginSignOut` detaches the stale mirror locally even offline (`detachStale`), and sign-out/write storage calls route `version-changed` through `checkUpgrade`. `packages/core/test/client.test.ts` and `formal/protocol/boundaries.replay.test.ts` cover all four fixes.

At 7c9ab84 `sync.model` remains in sync and `protocol.replay` is updated: `SignOutConsent` binds observed `{ pending, membership, sessionEpoch }` through confirmation and reconfirmation so epoch 1 consent cannot revoke or detach a refreshed epoch 2 session for the same membership. `packages/core/test/client.test.ts` covers the same-membership refresh sequence.

At 2d7b6ce `sync.model`, `access.model` and `protocol.replay` remain in sync: `Sync.push` decodes `Operation` instead of `NewOperation`, so a legacy unmeasured buy already in an outbox commits and is acknowledged like any other operation instead of returning 426 forever. `Client.send` still records only `NewOperation`. No commit, acknowledgement, cursor or access transition changed, and the models abstract operation shape. `apps/server/test/sync.test.ts` covers the upload and pull.

At aef0bdc the sync model and protocol replay remain in sync. A sized cup requires cupSizes=1 before page delivery. No acknowledgement or cursor transition changed. Client version negotiation is outside the model. packages/core/test/unit-pull.test.ts and apps/server/test/sync.test.ts check capability advertisement, HTTP 426 and resumption at the same cursor.

With automatic time-based shopping sessions, `sync.model` and `protocol.replay` remain in sync: `Client.send` computes the derived session index via `projectAt(at)` and `seenBy` drops the retired `finish` rule; no commit, acknowledgement, cursor, membership, or release boundary changed.

At e9a3021 `sync.model` remains in sync and `protocol.replay` is updated: `ClientState` drops `deferredClosure`, which only described retired `finish` writes, while `pending` and `deferred` keep their meaning. A `settings` operation requires sessionSettings=1 before page delivery. No commit, acknowledgement or cursor transition changed. packages/core/test/client.test.ts, packages/core/test/unit-pull.test.ts and apps/server/test/sync.test.ts cover the lease, the capability, HTTP 426 and resumption.

At ae8fd82 `sync.model` and `protocol.replay` remain in sync: `Client.send` reads operations with their derived sessions through `sessionsAt`, and `seenBy` also lists related operations from the previous session. No commit, acknowledgement or cursor transition changed. packages/core/test/client.test.ts covers a stored trip that differs from the derived one.

At 89e222a `sync.model` and `protocol.replay` remain in sync: `seenBy` adds older related operations that no later one lists. No commit, acknowledgement or cursor transition changed. The event stream test waits for the replacement session instead of racing it.

At 1efd6f2 `sync.model` and `protocol.replay` remain in sync: `Client.send` can take an edit to decide and resolves it from the same time and operations it stamps. No commit, acknowledgement or cursor transition changed. apps/mobile/src/features/shopping/removal.test.ts drives the real client across a session boundary.
