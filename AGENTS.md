# Namko development

Read PRODUCT.md for behavior and TECHNICAL.md for the architecture. Follow the engineering gates below, adapted from KvitBit at af8c487de892a121e766be1335d038f257c12eea.

## Verification router

Before editing packages/core/src/{purchases,list,history,meals,units,unit-catalog,unit-forms,unit-graph,unit-seeds,operations,pack-sizes}.ts, packages/core/test/eventlog.test.ts or formal/shopping, read .agents/skills/verify-shopping/SKILL.md and run its checks after the change. The precise coverage record for model and replay is formal/manifest.json. Keep new verification skills and this router aligned with guarded paths.

Before changing client journal commits, sync delivery, household admission or release promotion and selection, read .agents/skills/verify-protocol/SKILL.md. The sync, access and release entries in formal/manifest.json list guarded files.

Use bounded TLC with negative controls and implementation replay for protocols. Use exhaustive tests for finite policies and independent oracles for generated inputs. State bounds and assumptions. Call sampled tests property tests. Never weaken a property for a product bug. On digest drift, use /maintain-formal-verification-skill and classify each check as in sync, updated, bug or blocked before updating digests separately from product fixes.

## Code and checks

Keep domain decisions pure. Put framework, I/O and storage details in adapters. UI renders state and sends intents. Use Effect.fn for services, typed failures, Config and Schema. Wrap foreign calls with Effect.try or Effect.tryPromise. Run Effects only at allowed boundaries. Prefer inference and domain constructors over assertions. Keep comments short and focused on invariants. Follow modern-web-guidance for web interface work.

Use the pinned Bun version. Run bun run check:changed before pushing. For this initial repository it runs the full check graph. Add new checks to Turbo, keep mutating tasks uncached and ensure all real inputs affect cache keys. Never raise complexity or coverage limits, add production exclusions or relax lint rules to pass. Each scored unit must stay at or below 15 static complexity and 30 coverage-adjusted CRAP.

When introducing another source root, cover it in typechecks, import-cycle checks, ETSX lint, Knip, test discovery and coverage. Keep the root CI graph and workspace scripts in sync. Keep secrets out of the repository, fixtures and logs.
