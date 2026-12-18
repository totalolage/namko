# Application verification

Track the [roadmap](../ROADMAP.md) here. A local check establishes only the behavior it exercises. Live household access remains off pending a trusted public route, production approval and credential provisioning.

## Current evidence

| Milestone | Executable evidence | Remaining acceptance |
| --- | --- | --- |
| Shared list | Core replay covers a partial purchase, undo, re-tick, duplicate delivery and reopening. The Chromium journey in the Docker smoke test uses the exported clients and a local test identity with PGlite. | Repeat across independent phones, including an interrupted initial pull and a restart without signal. |
| Access and trip closure | Membership tests use synthetic verified identities. Core tests cover carryover and late purchases. Protocol checks model stale writes, decisions, retries and crashes. | Verify real Google enrollment, removal, readmission and competing shoppers on the trusted route. |
| Planning and cooking | Projection tests exercise ingredient conversion, portions and shared needs. | Walk through planning, batch cooking and private photos across clients. |
| Learning | History tests cover compatible quantities, ordering, package choices and restock timing. | Confirm the suggested order and quantities on successive completed trips. |
| Installation and recovery | The disposable Compose checks exercise migrations and database and file restoration. Release tests use temporary signing keys to assemble, verify, promote and roll back a release set. | Run GitHub delivery, verify the image and signed artifacts, install on TrueNAS and exercise the device matrix and external-network exit demo. |

## Disposable rehearsals

- Chromium added Молоко on desktop, reopened, purchased and undid it. The PWA loaded that list through a fresh browser context, lost connectivity, recorded another purchase, reloaded with the pending ID and uploaded it after reconnecting. The journey checks that the worker never caches private API responses.
- Chromium rejected an incomplete worker install, reopened the old shell offline, then activated a complete build. An open tab could still fetch an old chunk while a reused URL returned the current asset.
- A rendered household Compose deployment on loopback with isolated volumes and no Google credentials migrated PostgreSQL, promoted the rollback set, became ready and denied anonymous household access. The served APK digest matched the locally signed file.
- A local x86-64 release build used disposable signing material. The packaged runtime matched the planned managed fingerprint. The container served the signed APK and update, then a JavaScript-only release, then a targeted rollback. Each promotion verified content hashes. These versions belong to a disposable history and have no public release tags.
- At 320 CSS pixels, Chromium followed the signed-out website link to `/?install=android` and downloaded the disposable APK from the container. Its SHA-256 matched both the page and the signed file. The rehearsal supplied a 401 and mapped the metadata URL to loopback. It did not contact the public origin.
- The mobile session tests exercise the production HTTP gate against a fixture server. A 426 blocked subsequent sync, allowed a fresh APK lookup and reached the fake installer. A missing compatible OTA also switched to native recovery.
- Device installation was blocked by an emulator already in use. No device persistence, install, upgrade or rollback result is claimed.

## Implementation decisions

- Item quantities share a unit family. Litres and millilitres can be combined, as can grams and kilograms. No conversion between mass and volume is inferred.
- Package history weights each older observation by 0.9 and retains choices scoring at least 45% of the leading score. Route observations decay by 0.8 per trip. These are starting heuristics. Neither changes a recorded purchase.
- The Effect EventLog prototype remains the reference for replay and retry behavior. The client adapters implement the journal contract directly to commit a page and its server cursor together and preserve server order independently of local pending edits. This departs from the preferred EventLog adapter. There is one journal per store. A pending ID points to the operation in that journal. Photo bytes use a separate queue.
- Release planning uses the managed Expo fingerprint. Prebuild changes the detected workflow to generic, so the APK build pins the planned value before generating Android resources. Reject a signed APK with a different embedded runtime.

## Reproduction

Use the versions in [CI](../.github/workflows/ci.yml). Install dependencies with the frozen lockfile and install Playwright Chromium. Run `bun run check:changed` for the integrated checks. Run `bun run verify:formal --wide --only shopping.model` for the larger shopping bound. The [formal manifest](../formal/manifest.json) records the checked assumptions and negative controls. The [release guide](../deploy/release.md) describes the isolated signing rehearsal. Only disposable databases may be used for integration tests.

## Shared Turbo cache

`bun run check` and `bun run check:changed` use the signed remote cache configured in
[turbo.json](../turbo.json) (`https://turbo.nas.kalny.net`, team `namko`) via `dotenvx run -f
.env.local --ignore=MISSING_ENV_FILE`. On trusted development machines, store the bearer token and
signing key in your OS secret store (for example FreeDesktop Secret Service via `secret-tool`) and
reference them from a gitignored `.env.local` at the repository root:

```dotenv
TURBO_TOKEN=$(secret-tool lookup service namko-turbo key token || true)
TURBO_REMOTE_CACHE_SIGNATURE_KEY=$(secret-tool lookup service namko-turbo key signature || true)
```

Keep `|| true` on each lookup so a locked keyring or missing secret resolves to an empty string
and fails closed (otherwise `dotenvx` passes the literal command text as the key). Signing keys must
be at least 32 bytes (`futureFlags.longerSignatureKey: true` in [turbo.json](../turbo.json)).

For individual tasks run `bunx dotenvx run -f .env.local --ignore=MISSING_ENV_FILE -- turbo run
build:web`. Anyone with both secrets can publish trusted results. Keep the signing key off the
cache server.

GitHub Actions passes repository secrets `TURBO_TOKEN` and
`TURBO_REMOTE_CACHE_SIGNATURE_KEY` to the check step, including when called
by the release workflow; existing environment variables take precedence and a missing `.env.local`
is ignored. Without a token, Turbo disables remote caching and uses local caching only. If a
`turbo login` token is present without `TURBO_REMOTE_CACHE_SIGNATURE_KEY`, Turbo still queries the
remote cache and rejects unverifiable artifacts with a signature warning; set `TURBO_CACHE=local:rw`
to skip remote reads and writes. GitHub still restores the local cache snapshot. Tests, coverage,
formal verification, packaging and smoke checks still run on every check.
