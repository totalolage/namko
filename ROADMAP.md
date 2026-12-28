# Namko implementation roadmap

> Milestones that mention joining or finishing a shop, planned batches or cooking predate automatic shopping sessions. PRODUCT.md describes the current behavior.

The first usable milestone is a shared shopping list on two phones. Either shopper can add an item, lose signal, tick or undo it, restart the app and reconnect without losing work. Build that path before introducing meal planning or learned preferences.

The [product specification](PRODUCT.md) defines behavior. The [technical specification](TECHNICAL.md) defines the stack and release constraints. Screen IDs refer to the [flow inventory](docs/design/flows.md) and [interactive gallery](docs/design/screens.html). See the [verification record](docs/verification.md) for current evidence and outstanding acceptance checks. Apply the [KvitBit adoption checks](docs/kvitbit.md) at the indicated steps.

## Original starting point

The [EventLog prototype](packages/core/test/eventlog.test.ts) exercises Bun SQLite reopening, replay and simulated delivery retries. The [formal harness](formal/README.md) checks a bounded shopping model. The gallery uses sample data. The Compose smoke deployment serves a status page. The portable updater runs in tests. Real network sync, native persistence, household access and release delivery still need implementation.

## 1. Share a list across devices

Deliver in the following order. Each step should leave an executable test or demonstration.

| Step | Work | Evidence to move on |
| --- | --- | --- |
| 1A. Local list | Define versioned operations for item creation, list changes, removal, purchase and undo. Keep item, operation, purchase and membership identities distinct. Separate required and purchased amounts. Use a pure projection behind an Effect 4.2.0 EventLog adapter. | A Bun test replays a list with different items, a partial purchase, undo and re-tick. Reopening retains the list and unsent entries. Replaying a retry changes nothing. |
| 1B. Storage across clients | Run the same journal contract against IndexedDB in web and PWA and SQLite on an Android device. Exercise schema upgrades and interruption. Use the journal itself as the outbox for record changes. | Kill each client offline, reopen and rebuild. Verify the same operation IDs remain pending. If native SQLite fails, document the failing case and validate a replacement adapter before relying on Android persistence. |
| 1C. Private household | Implement PostgreSQL migrations, manually seed the root email and activate it through verified Google sign-in with Better Auth. Support advance invitations. Scope local storage and server operations to the active membership generation. | Test root activation and invited sign-in (A1), and inviting a new address (H2). Verify the membership check denies an unapproved account and a stale membership fixture. Request handling and readmission follow in milestone 2. |
| 1D. Real sync | Define membership-scoped Effect HTTP contracts for push and resumable pull. Deduplicate stable operation IDs. Use PostgreSQL notifications and SSE to prompt pulls, with polling fallback. | Verify both endpoints reject stale memberships. Drop a response after commit, interrupt a pull, resume it and repeat delivery. Two test clients converge after restart. A second independent purchase stays distinct. Pass the protocol checks below. |
| 1E. First shopping demo | Connect the shared presentation logic to the web UI, installable PWA and Android list. Show first sync and retry (A7), an empty list (L0), shared edits and trip-local ordering (L1–L3), bought rows and undo (L7), and offline shopping with automatic catch-up (S1). | Retry an interrupted first sync on an empty household and reach L0. Run the opening scenario on two phones using the PWA and Android app. Verify new items appear at the bottom, the next unchecked row stays there after a tick and the web view agrees after reconnect. |

**1E update integration.** Wire the mobile checks to Expo and a fixture release server. Test offline launch, late downloads, required updates, permission recovery, and PWA cache replacement with a tab still open. Production signing follows in milestone 5.

**1D protocol checks.** Model push, commit, acknowledgement, pull, durable application and cursor advancement with bounded TLC. Include retries and crashes. Verify that acknowledgement follows server commit and cursor advancement follows durable application of changes and deletions. Require negative controls that acknowledge early or advance the cursor early to fail their respective invariants. Replay the traces against the sync implementation and record bounds, assumptions and source digests.

Start **1A** with a failing replay test for a 3 L need, a separate bread item and a 1 L purchase. Expect 2 L due after reopening. Undo restores 3 L. A fresh tick must survive a retry of the old purchase and its undo. Extend the existing model alongside the projection and follow the [shopping verification procedure](.agents/skills/verify-shopping/SKILL.md) before changing guarded files.

## 2. Make access and trip closure safe offline

Build on the verified transport and membership boundary from milestone 1. Membership decisions stay online. Household work continues offline after the first successful sync.

- **Access (A2–A4, H1–H6).** Add waiting, approval, decline, later invitation and ancestry-based removal. Reparent children, cancel unused invitations and protect the root. Reject revoked writes, clear the old local household on confirmation and isolate reinvited memberships.
- **Purchases and closure (L4–L9, F1–F5, S1–S3).** Support custom packages, partial amounts and undo. Show who is shopping (L1), support joining (L8) and offer finish with outstanding items or a full basket (L7–L9). Only joiners and shoppers who ticked participate. Support individual finish and reviewed finish for everyone. Allow a pending offline close and immediate next list. Carry only the remaining needs forward.
- **Reconciliation (S4–S6, S8).** Track carryover separately from new additions. Preserve both independent purchases pending a decision. Merge concurrent next lists and flag overlaps. Any active member can resolve a shopping conflict. The first server-accepted decision wins.

**Exit demo.** Split a trip across disconnected phones. Close on one and buy carried milk on the other. Reconnect in both orders. Reduce only the matching carryover, request review if its quantity changed and keep new milk intact. Race conflicting resolutions and access decisions against real PostgreSQL. Remove and reinvite a shopper with queued edits and verify the old changes never enter the new membership.

## 3. Plan meals and cook

Build on the item, quantity and closed-trip records from milestones 1 and 2.

- **Recipes and planning (P0–P4, P8, S7).** Create and edit recipes with optional photos. Queue photo bytes separately. Suggest household items, allow new names and merge duplicates without losing references or history (R3). Start undated selections at 1×. Merge independent offline edits and ask about changes to the same field.
- **Kitchen check (P5–P7).** Start fresh, group by item and combine only exactly convertible units. Keep unmeasured items once. Add selected shortages to existing needs. Track recipe contributions so plan edits propose changes only to affected ingredients. Save the full confirmed total and preserve purchases.
- **Cooking (C0–C2).** Move each planned batch into cooking at closure. Retain earlier uncooked batches, flag missing items until bought or dismissed and mark repeated meals cooked independently.

**Exit demo.** Run the plan-and-buy walkthrough offline through restart and sync. Check the milk adjustment from 3 L to 2 L, mixed weight and count edits, partial purchases, a missing ingredient and two batches of the same dish. Confirm a photo upload can resume without delaying list edits.

## 4. Learn from completed shopping

Purchase history can start after milestone 2. Include recipe purchases from milestone 3 before accepting the feature.

- **Restock (R0–R2).** Make purchases searchable immediately. Estimate repeat needs from purchase amounts and intervals. Increase an existing row, skip for one trip or hide indefinitely.
- **Packages (L4–L6).** Learn household shortcuts per item. Weight recent sizes more strongly. Tap buys the listed amount. Release a stationary long press to choose a usual, previous or custom size.
- **Route (L1, L3, L7–L8).** Learn relative order separately for each shopper and combine those observations into one household order. Exclude undone ticks and manual moves. Apply new preferences only to the next trip, including carryovers.

**Exit demo.** Start empty. Replay the product’s package examples, a one-off store detour, a sustained route change and a split shop. Verify a normal tap after a partial purchase adds the displayed usual pack. Document chosen weighting parameters and their test cases. Keep example groceries out of production defaults.

## 5. Install and upgrade on TrueNAS

Start a disposable Compose deployment during milestone 1 to test routing and sign-in early. Release the household build after the preceding demos pass.

- GitHub Actions builds the signed APK with the household HTTPS origin embedded. Publish a versioned GHCR image containing the API, web UI, PWA and downloadable APK. Supply TrueNAS Custom App Compose YAML using prebuilt images, persistent PostgreSQL and separate photo storage.
- Document setup, manual root seeding, migrations before server startup, backup, restore and rollback. Route HTTPS through Pangolin with Google sign-in inside Namko. Verify live catch-up and polling through that route.
- Exercise manual APK download, update discovery, interrupted installation, retry and signed upgrade (A5, A6, A8).
- Run the [release matrix](TECHNICAL.md#app-updates) on a device. Reject mismatched runtimes, invalid signatures and corrupt downloads. Exercise JavaScript-only delivery, native upgrades, mandatory floors and signed rollback with queued edits. Test recovery from an incomplete PWA release.
- Verify API and database compatibility, the migration soak and bounded release model in the [stack audit](docs/kvitbit.md).

**Exit demo.** Install on an empty test deployment, sign in from outside the home network, complete a shared trip and upgrade with unsent work on a phone. Prove the release can recover to a compatible version with household data and photos intact.

## Checks that travel with the work

Follow [repository gates](AGENTS.md) and the [engineering constraints](TECHNICAL.md#engineering-constraints) at every milestone. Register new source roots and checks in the existing graph as they land.

- Classify each operation as a local read, queued write or online-only action. Check contract parity, PGlite integration, real PostgreSQL contention and previous-release compatibility.
- Use exhaustive finite policies, independent quantity oracles and bounded protocol models with negative controls, implementation replay and recorded assumptions. Cover closure, membership, concurrent decisions and rollback when those behaviors land.
- Turn the gallery walkthroughs into Playwright and Expo journeys against the real clients. Check layout, contrast and bottom anchoring across the gallery sizes, including the Ukrainian examples. Run production mount checks and nightly provider sign-in, offline restart, reconnect and signed upgrade tests as the relevant clients become available.
