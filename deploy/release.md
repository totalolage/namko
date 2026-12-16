# Namko mobile release sets

This is the contract between the [release workflow](../.github/workflows/release.yml), the [release CLI](../scripts/release.ts), the [release module](../apps/server/src/release/) and the image and Compose wiring. It implements [Publish and serve](../TECHNICAL.md#publish-and-serve) and roadmap milestone 5.

## Release set

A release set is a directory. The image carries the set CI built at `/app/release`. The server serves the promoted set from the persistent volume named by `NAMKO_RELEASE_DIR`. Without that variable every release route reports no release.

```
index.json            release index, replaced atomically by promotion
apk/<versionCode>.apk signed APKs that the index still retains
assets/<sha256>       content-addressed OTA assets, lowercase hex SHA-256 of the bytes
```

`index.json` holds:

| Field | Meaning |
| --- | --- |
| `schemaVersion` | `1` |
| `sequence` | Release number. Every published release increments it. Promotion never adopts a lower sequence. |
| `version` | `<major>.<minor>.<sequence>` from `apps/mobile/app.json`. It is also the image tag. |
| `origin` | Household HTTPS origin from `expo.extra.apiOrigin`. Asset and APK URLs use it. |
| `floors` | `minSupportedVersionCode` and `minSupportedJsApiVersion` reported to clients. |
| `obtainiumUrl` | Optional and passed through to clients. |
| `apks[]` | `version`, `versionCode`, `runtimeVersion`, `sha256`, `sizeBytes`, `publishedAt`. The file is `apk/<versionCode>.apk`. |
| `updates[]` | `id`, `runtimeVersion`, `createdAt`, the exact signed manifest `body`, its `signature` and the `assets` (`sha256`, `contentType`) it references. |
| `channels[]` | One entry per runtime. `current` is `{kind:"update", id}` or `{kind:"rollBackToEmbedded", body, signature}`. |

An APK's `versionCode` equals the sequence of the release that built it. The newest retained APK is the latest native release.

## Serving

`apps/server/src/release/routes.ts` exports `mobileReleases`, a router layer that needs `FileSystem` and `HttpPlatform` from `BunHttpServer.layer`. The server reads `index.json` on each request, so a promotion takes effect without a restart. An unreadable index is logged and treated as no release.

| GET route | Response |
| --- | --- |
| `/api/mobile/releases/latest` | Latest APK as `{version, versionCode, apkUrl, apkSha256, sizeBytes, minSupportedVersionCode, minSupportedJsApiVersion, obtainiumUrl?}`, `no-store`. 404 when no APK exists. |
| `/api/mobile/releases/:version/apk` | That retained APK as `application/vnd.android.package-archive` with an attachment filename, immutable. 404 otherwise. |
| `/api/mobile/updates/manifest` | Expo Updates protocol 1. Reads `expo-platform`, `expo-runtime-version`, `expo-current-update-id` and `expo-embedded-update-id`, or the `platform` and `runtime-version` query. Returns signed `multipart/mixed` with a `manifest` or `directive` part plus `extensions`, or 204 when there is nothing to apply. Returns 400 for another protocol, a non-Android platform or a missing runtime. |
| `/api/mobile/updates/assets/:sha256` | Bytes of an asset the index references, immutable. 404 for unknown or malformed keys. |

An update returns 204 to a client already running it. A rollback returns 204 to a client already running its embedded update.

## Signing

CI signs each manifest body and rollback directive with RSASSA-PKCS1-v1_5 SHA-256 (`keyid="main"`, `alg="rsa-v1_5-sha256"`) while assembling the set. It checks every signature in the index against the public key of the certificate the app embeds before writing the set. The server serves stored bytes and holds no private key. The image contains no private key.

The update key may be PKCS#8 or PKCS#1 PEM, which `npx expo-updates codesigning:generate` writes. The certificate is public but stays out of the repository for now. The workflow writes it to `apps/mobile/certs/expo-updates.pem` on the runner and adds `updates.enabled`, `codeSigningCertificate` and `codeSigningMetadata` to that runner's `app.json` before computing the runtime and building. The committed config keeps OTA disabled so local builds never expect signed updates.

## Workflow modes

Every push to `main` runs the full checks in **Namko release**. After verification, the workflow compares the pushed commit with the most recently published stable version, excluding releases whose notes start with `Mode rollback,`. This keeps a documentation push from republishing a rolled-back change. It runs `auto` for the first release or when [release inputs](../scripts/release-pending.sh) differ. Documentation and tests alone skip publication. A failed publication leaves outstanding changes eligible on the next push. If the release lookup or tag resolution fails, the workflow stops. Fix the lookup or restore the tag before retrying.

Automatic and manual runs share a queue. Each eligible push publishes after its checks pass, even if a later commit has reached `main`. Runs already covered by a published release skip. A commit removed from `main` or on a divergent history fails the ancestry check. Rerun a failed workflow while its commit is still eligible, or dispatch `auto` on the current default branch. Manual dispatch bypasses change detection and defaults to `dry-run`.

Each release packages the server, web clients and signed mobile artifacts together. After GitHub publication, the [LAN updater](README.md#automatic-household-updates) installs the newest stable release by digest. Phones receive the new release after the household server promotes it.

The workflow accepts these modes:

| Mode | Result |
| --- | --- |
| `dry-run` | Plans like `auto`, builds everything with ephemeral keys, smoke-tests the image and uploads the package as a workflow artifact. It publishes nothing. |
| `auto` | Builds an APK plus OTA on the first release or when the native fingerprint differs from the latest APK. Otherwise publishes OTA only and carries the APK forward. |
| `apk` | Forces a new APK plus OTA. |
| `ota` | Publishes OTA only. Fails when there is no APK yet or the fingerprint differs from the latest APK. |
| `rollback` | Signs a rollback to the embedded update for `runtime`, or the latest APK's runtime when empty. The runtime must belong to a retained APK. |

Every mode runs the CI checks before signing and builds the server and web clients from the checked-out commit. Manual publication requires the current default branch tip. Rollback also accepts a published stable version tag so the server can come from an earlier release. A dry run may use a development branch.

`min_version_code` and `min_js_api_version` change the floors. Omitted floors carry forward. The plan rejects a native floor above the APK this release leaves as latest, so a working upgrade path always exists.

Retention keeps the newest three APKs, their runtimes, the newest five updates for each runtime and each runtime's current update. Assembly drops the rest and promotion deletes files no longer referenced.

### Native build checks

When the plan builds an APK, the workflow sets `versionCode` to the sequence and `version` to the release version, then recomputes the fingerprint and stops if numbering changed it. It pins that fingerprint in the runner configuration because generating a native project changes Expo’s workflow detection. After `expo prebuild` and `gradlew assembleRelease` it aligns and re-signs the APK with the release keystore, prints the signer, and checks the package name, the `versionCode` and the embedded runtime.

### Secrets

Every mode except `dry-run` stops before building when one is missing.

| Secret | Use |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Release keystore, base64 |
| `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | APK signing |
| `EXPO_UPDATES_PRIVATE_KEY` | RSA private key PEM for manifests and directives |
| `EXPO_UPDATES_CERTIFICATE` | Matching certificate PEM embedded in the APK |

The workflow uses `GITHUB_TOKEN` for GHCR and the GitHub release. Back up the keystore and the update key outside GitHub. Losing either prevents signed upgrades of installed apps. Changing the update certificate changes the runtime fingerprint and needs a new APK.

### Publication

The workflow reads the previous set from `ghcr.io/totalolage/namko:latest`. When that image is missing it plans a first release only if the GitHub packages API reports the package absent. Any other lookup failure stops the run instead of restarting the sequence.

It runs `bun run build:server`, assembles the set into `dist/release`, verifies it and builds `deploy/Dockerfile` with context `dist`. [`release-smoke.sh`](../scripts/release-smoke.sh) then starts the image read-only and checks health, the latest release, the APK digest, each runtime's signed manifest or directive and every current asset digest.

Only after that check passes does it push `ghcr.io/totalolage/namko:<version>`, move `:latest` and create GitHub release `v<version>`. The release includes the rendered `namko-<version>.yaml`, the release index, the APK when one was built, `image.txt` and `SHA256SUMS`. Before moving `:latest`, the workflow checks the versioned push digest against GHCR and adds the immutable image reference to the checksums. The earlier workflow artifact has no published digest.

`release.ts render-compose` renders `deploy/household.yaml` by replacing every `ghcr.io/totalolage/namko:VERSION`. It fails on a template without that placeholder.

## Promotion and recovery

The household Compose YAML runs `bun /app/namko-release.js promote --from /app/release --to /data/releases` after migrations and before the server starts.

`promote` reads both indexes. When the image's sequence is lower than the promoted one it keeps the newer index and changes nothing. Otherwise it copies missing referenced files through temporary names, checks every referenced file's size and SHA-256, and writes `index.json` through a temporary file and rename. Only then does it remove unreferenced files. A failed check leaves the previous index in place and fails the step, so the server does not start on a broken set.

Rolling the TrueNAS image back therefore keeps the newer release set. Use the `rollback` mode to return phones to their embedded bundle. To serve an older set deliberately, stop the app, restore the release volume from backup and start it again. Back up the release volume with the database and photos.

`release.ts verify --dir <set>` runs the same artifact checks without changing anything.

## Verification

- `apps/server/test/release-plan.test.ts` covers every mode against a first release, an unchanged runtime and a changed runtime, along with floors, retention, manifest selection and multipart framing.
- `apps/server/test/release-set.test.ts` assembles an APK plus OTA release, then OTA only, then a rollback, with real RSA keys. It checks signatures with raw WebCrypto and covers promotion, corruption and every route.
- `apps/server/test/release-compose.test.ts` renders the household YAML.
- Locally, the CLI built a set from openssl keys (PKCS#8 and PKCS#1, 2048 and 3072 bits) and openssl verified the signatures. The smoke script passed against a server image carrying a release set and a rollback set. It failed on a tampered asset.

## Gaps

- The local x86-64 rehearsal exercised Gradle release optimization, alignment, disposable signing, certificate verification and the embedded-runtime check. Run `dry-run` on GitHub before publication.
- No device has installed an APK or applied an OTA or rollback from this server.
- Planning rejects a JS floor above the app’s `JS_API_VERSION`. Verify every retained runtime has a working upgrade before raising a floor.
