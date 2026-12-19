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
