---
name: verify-shopping
description: Check purchase retries, undos and late delivery when editing the shopping projection, journal integration or shopping model.
---

A purchase must survive closure and duplicate delivery exactly once unless its own undo arrives. Losing a late purchase can send the household back for groceries it already has. A retry of an undone purchase can corrupt restocking.

Run `bun run verify:formal` with Bun 1.4.2 and Java 17, then `bun test packages/core/test`. For a wider check run `bun run verify:formal --wide --only shopping.model`. Read TLC outcomes with /statechart. Logs are under formal/.cache/logs.

- In packages/core/src/purchases.ts, projectPurchases folds ShoppingAction values. Buy records an immutable purchase ID, Undo remembers that ID and Close marks the trip closed. Each model action corresponds to folding one more input and observing the resulting map. Re-ticking a purchase needs a fresh ID.
- formal/shopping/Shopping.tla checks Preserve for two purchase IDs (four wide) in one trip, in arbitrary order with repeated deliveries. It abstracts the map to its keys. The replay test enumerates every trace through length five for two IDs buying the same item. The SQLite integration separately exercises the library. Neither model nor replay proves network, storage, quantity or membership behavior.
- Coverage starts with the working changes based on f6cc57b. The precise file hashes in formal/manifest.json identify the checked code. Advance the sync commit to the last reviewed source commit only after rechecking the correspondence.
- The ForgetUndo mutant must fail when an undo arrives before its purchase. DropLate loses a purchase after closure. Collapse loses an independent purchase for the same item. To check the real test in a scratch copy, delete the ID from undone on buy. The replay must fail, then pass after restoring the source.
- Reproduce unexpected traces in the real projection. Keep a failing property strict if the behavior violates the product rule. If the abstraction is wrong, correct the model and rerun the mutants. For intentional changes follow /maintain-formal-verification-skill before refreshing digests. Keep verification refreshes separate from product fixes.

At 5acb58f the versioned projection in packages/core/src/list.ts also replays these traces. The extended model counts one litre per active immutable ID against three litres and holds one bread constant. Close maps to a solo finish after join, observing the next list. The DoubleCount negative control must violate Preserve on a retry. The bounded quantity case covers neither arbitrary sizes nor plan changes. See packages/core/test/household.test.ts for additional examples.

At 6b85a8f the one-unit-per-tick case is unchanged after unit normalization. The new units.ts scales exact volume and weight units. The generated grid in household.test.ts compares mixed litre and millilitre inputs against an independent integer oracle. TLC still uses whole litres only.

At 73abe7e the model still abstracts away catalog images. The replay now runs every bounded trace with and without a photo ID on the initial milk addition. Both runs must agree on rows and purchases, and the pictured run must retain the ID. In a scratch copy replace the value stored by photosOf with a different ID to check that the replay detects a lost reference. The household tests cover merges and recipe edits. The replay does not check image bytes or delivery.

At 45f1978 the pictured replay also replaces the photo with a stale amount after each trace. Only the image ID may change. The quantity model is unchanged. Removing the photoOnly guard from applyEdits in a scratch copy must fail row equality.

At c5de09e the replay also buys milk in cartons with one item-specific link of 1 carton to 1000 ml. Every bounded trace must leave the same quantities due as litre purchases. The model still counts one litre per tick. In a scratch copy make the base function in units.ts return carton for that unit and check that row equality fails. This case does not cover arbitrary link graphs or changing ratios. The catalog and shopping tests separately exercise conversion paths, linked forms, scaling, and recipe checks.

At d728a17 kitchen checks can clear fully stocked rows and keep unmeasured checks separate. These decisions are outside the shopping traces. Both the model and the linked replay remain in sync. The unit shopping tests cover those kitchen decisions separately.

At 4f11ef0 replay advances through immutable link snapshots. The same carton and litre observations still agree. Mixed spoon totals and clearing checks across display units are outside the model and covered in unit-shopping.test.ts. Both shopping checks remain in sync.

At ebfb8e7 moves do not introduce units into the catalog. As of 7917bfd explicit item names and unit-specific moves leave the purchase model and replay in sync. Manual order no longer carries to the next trip. The bounded traces contain no moves or renames. household.test.ts checks those separately, including carryover and recipe names. A scratch replay that forgot earlier undos on buy failed as expected.

At 3d2e18d the purchase model remains in sync. The replay now repeats every bounded trace with a 500 ml pack declared in a recipe. The milk row must offer 0.5 l and purchases and amounts due must be unchanged. Removing the offerPacks call in a scratch copy failed that replay. Multiple pack sizes, incompatible units, recipe edits and merged ingredients are covered separately in unit-shopping.test.ts.

At 241d99d the model remains in sync. Metadata `set` operations with `photoOnly: true` and `commonPacks` replace an item's declared packs and project `itemPacks` while leaving purchases and amounts due unchanged. The shopping replay repeats every bounded trace with a `photoOnly` replacement swapping the 500 ml pack for 2000 ml (offered as 2 l) and verifies purchases and amounts due match the base trace. Clearing packs and registering pack units are covered in unit-shopping.test.ts.

At 8d4f373 the model and replay remain in sync. Edits replace only the pack group that existed at edit time. Merges are outside the bounded traces and covered by unit-shopping.test.ts in both directions. In a scratch copy, discarding the replacement pack list failed the replay's 2000 ml assertion.

At ab75353 `commonPacks` and `itemPacks` were removed from operations and projection, and `buy.amount` now requires a positive finite number. `shopping.model` remains in sync (it already models positive 1 L ticks without declared packs). `shopping.replay` was updated to drop the removed declared-pack replay branch. Positive-only purchase validation and satisfying unmeasured rows with positive purchases are covered separately in unit-shopping.test.ts.

At 33e4ba7 `Operation` restores `buy.amount: Schema.NullOr(number)` so historical unmeasured purchases already stored in journals still decode and satisfy unmeasured rows without entering suggested sizes, while `NewOperation` and `Intent` continue to require positive `buy.amount` on new writes. `shopping.model` and `shopping.replay` remain in sync; legacy unmeasured buy decoding and projection are covered separately in unit-shopping.test.ts and storage-sqlite.test.ts.

After 442f99c a `buy` may carry an optional `pack: {amount, unit}` with positive contents per pack. Such buys must use the `balení` unit, `buy.amount` counts whole packs, and contents use a different, nonblank unit. Pack contents never convert, so a pack need is credited by count only. `shopping.model` remains in sync because it already abstracts quantities to one counted unit per tick. `shopping.replay` repeats every bounded trace with milk needed and bought in packs of different contents. The amounts due and active purchase IDs must match the litre trace. `knownPackSizes` in packages/core/src/pack-sizes.ts must list each active purchase's contents, most recent first. In a scratch copy, scaling pack buys by their contents in units.ts failed the replay. Iterating purchases oldest first in pack-sizes.ts also failed it. Codecs, validation, deduplication, merges and later trips are covered in packages/core/test/pack-sizes.test.ts.

At c31eda6 shopping.model and shopping.replay remain in sync. The visible unit catalog now learns shopping units from retained trip rows. Quantity replay still sees every edit and link, and unlinked units still resolve to themselves at scale one. Vocabulary is outside the bounded purchase model. The discarded-row regression in packages/core/test/unit-shopping.test.ts failed before the fix and passes after it, including preservation of independent unit sources.

At 2d7b6ce `shopping.model` and `shopping.replay` remain in sync: only the comment on `NewOperation` changed in packages/core/src/operations.ts. The server now accepts legacy unmeasured buys from an outbox, a shape the projection already handled.

At 3fbb515 shopping.model and shopping.replay remain in sync. Czech -ík forms affect quantity labels and search aliases only. They leave conversion links and purchase replay unchanged. The unit catalog tests exercise saved spellings outside the bounded model. In a scratch copy, forgetting a prior undo on buy failed the replay.

At f601dff shopping.model and shopping.replay remain in sync. MorphoDiTa supplies display labels and search terms outside the bounded model. Existing spelling relations still govern link validation and replay. The catalog regression preserves a 1:2 pytel/pytle link even though the dictionary recognizes both forms. The replay caught a scratch mutation forgetting prior undos on buy.

At 941a97d the shopping model remains in sync. The updated replay runs each trace with both balení and kelímek purchases. Each tick still credits one container, regardless of its contents. Active IDs, quantities due and newest-first sizes must agree with the reference trace. Returning no sizes for cups in a scratch copy failed the replay. The exhaustive test uses the repository’s 30-second test timeout. Spelling, validation and separate size histories are covered by packages/core/test/pack-sizes.test.ts outside the model.

With automatic time-based shopping sessions, `shopping.model` remains in sync (Close still models sealing a session and carrying outstanding needs forward once, while late pre-rollover purchases still reduce carryover). `shopping.replay` now models Close by advancing `projectAt(now)` past `activeIdleMinutes` (2 hours) instead of emitting retired `join`/`finish` operations; sessions with no active (non-undone) purchases do not advance `trip`. Configurable thresholds (`settings` operation), per-person route walk gaps (`routeGapMinutes`), and ephemeral cookbook `kitchenNeeds` are outside the bounded purchase model and covered in `packages/core/test/household.test.ts` and `packages/core/test/unit-shopping.test.ts`.

At e9a3021 shopping.model and shopping.replay remain in sync after combining automatic sessions with cup purchases. Purchases are projected in the order they were made, so a tick delivered after a rollover still joins its own session. packages/core/test/household.test.ts checks both delivery orders outside the bounded traces.

At 90ea08a shopping.model and shopping.replay remain in sync. Idle windows and route gaps apply from the operation that sets them, so a change never reopens or splits a sealed session. The bounded traces contain no settings. packages/core/test/household.test.ts fails if the latest settings are replayed over earlier sessions.

At ae8fd82 shopping.model and shopping.replay remain in sync. Reading derived sessions moved into `sessionsAt` without changing how operations are assigned. packages/core/test/household.test.ts checks that a late sync which renumbers or merges sessions raises no false duplicate purchase.

At 89e222a shopping.model and shopping.replay remain in sync. The projection follows `seen` back through earlier edits when it looks for concurrent ones. The bounded traces contain no chains. packages/core/test/household.test.ts covers visits that merge across days.
