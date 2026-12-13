# Formal checks

Use Bun 1.4.2 and JDK 17. The runner downloads TLC 1.7.4 and verifies its SHA-256. Run `bun run verify:formal` for the runner self-test, digest check, bounded models, negative controls and replay. Use `--check-digests` for drift alone. A targeted `--only` run skips the self-test and digest check.

## Runner self-test

The counter fixture checks that the runner distinguishes genuine violations from timeouts, parse errors, empty searches and unrelated failures. The import fixture checks that a replay can call the real shopping projection. Fixtures make no product claims.

## Shopping

See the [shopping verification skill](../.agents/skills/verify-shopping/SKILL.md) for the correspondence, bounds, mutants and failure investigation. The manifest binds checks to the exact source digests. Never refresh a digest just to make a check green.
