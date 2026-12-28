# Ňamko on TrueNAS

## Installation boundary

Keep the existing stateless application and its image available for rollback. The [smoke template](truenas.yaml) describes the original LAN registration. Never point it at household storage. The [household template](household.yaml) is for release rendering and uses the same LAN target, `192.168.0.254:31842`. Use a separate Compose project and loopback port for rehearsals. Do not start both apps on the same address.

The registered origin is `https://namko.f8y.dev`. Pangolin routes it to the LAN target through `truenas-gateway`. The CNAME points to `vps2.kalny.net`. The routing owner must confirm trusted HTTPS and the health response before sign-in or household traffic. Do not bypass certificate checks. Keep Google sign-in inside Ňamko, with no second gateway login.

## Prepare a release

Use the [signed release workflow](release.md). Verify the release checksums and GHCR digest. Arrange private registry pull access on TrueNAS. In Apps, install via YAML with the rendered household Compose file from that release. Confirm all Ňamko services use the same release. Pin their image to the verified digest. Preserve the app name and volume identities across upgrades. The server serves the landing page at `/`, the installable app at `/app`, the APK and Obtainium setup at `/?install=android`, the desktop client at `/?desktop=1` and the [household API](../docs/api.md). The mobile release routes stay available when an API minimum is raised.

Before installation, replace the example pool path under `/mnt/tank/namko/config` with the actual restricted dataset. Use separate operator-managed environment files outside the source tree. Make them readable only by the deployment service.

- `postgres.env` supplies `POSTGRES_USER=namko`, `POSTGRES_DB=namko` and a unique `POSTGRES_PASSWORD`.
- `database.env` supplies `DATABASE_URL` using host `db`, port 5432, database and user `namko`, and the URL-encoded password.
- Recipe illustrations require `OPENAI_API_KEY` in the server’s `household.env`. Add `GEMINI_API_KEY` from a paid Gemini API project for optional fallback. Keep both keys out of builds and clients. Recreate the server container after changes. Camera and uploads work independently.
- One confirmed generation uses one household slot (one active request and ten starts per rolling hour per process). OpenAI’s `gpt-image-2` runs first. With explicit consent, quota, throttling or service errors allow one call to Google’s `gemini-nano-banana-3` at 1K, 3:2 with the same prompt. Neither provider is retried. For HTTP 402 check provider credit and the Gemini key’s project billing tier. Google’s free tier has no image allowance.
- `household.env` supplies `ANDROID_SIGNING_SHA256`, the release certificate fingerprint in uppercase colon-separated hexadecimal. Leave the Google variables absent during initial verification. After route approval, provide the existing registration’s `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and an independent high-entropy `BETTER_AUTH_SECRET`. The callback is `https://namko.f8y.dev/api/auth/callback/google`. Verify consent eligibility in the existing testing project.

PostgreSQL starts first. The migration service runs the bundled Drizzle migrator. Promotion checks assets on a persistent release volume before switching its index. The app reads that volume read-only and writes recipe bytes to a separate photo volume. Do not restart the server after a failed migration or promotion until its cause is understood.

Open the database service shell and run `psql -U namko -d namko`. Seed exactly once before the first sign-in. Enter the address privately at the prompt.

```sql
\\prompt 'Root Google email: ' root_email
INSERT INTO household_seed (email) VALUES (lower(trim(:'root_email')));
\\unset root_email
```

Check `/api/health` for HTTP 200 and `/api/ready` for `ready`. Confirm signed-out requests to `/api/household` return 401. Verify the trusted public route independently and compare `/.well-known/assetlinks.json` with the signed APK certificate. Confirm the seeded Google account activates as root, then invite a second eligible account and run the [exit demos](../ROADMAP.md). Check SSE catch-up and polling outside the LAN.

## Automatic household updates

Run `bash deploy/install-household.sh` on the always-on LAN host after initial installation and whenever the updater changes. This installs a reviewed copy outside the checkout and enables the user timer. Only one host should run it. The user needs systemd lingering, Bash, jq, curl, flock, GitHub CLI access to releases and deployments, the existing Secret Service entry for the GHCR pull account, and the trusted `nas` SSH alias with noninteractive Docker and TrueNAS Apps management access. Verify those work under the user service, including after a reboot. Keep the NAS configuration on restricted environment files. No inbound webhook or NAS login in GitHub is needed.

Every five minutes the host checks the latest stable GitHub release. While offline it can miss intermediate versions and will catch up directly to the newest set. Only releases with checksummed `image.txt` and a matching release index qualify. The updater pulls the pinned digest with a temporary Docker login in RAM, checks the image index, and refuses older sequences or conflicting pins. A signed rollback published with a higher sequence qualifies too.

Updates briefly interrupt household access. The updater stops the server, saves the previous pin, a PostgreSQL dump and a tar archive of photos and releases together under the encrypted dataset's `backups/auto-*` directory. It validates both archives before submitting the existing custom Compose configuration with just the application, migration and promotion image pins replaced. Keep independent off-host backups and prune old recovery directories according to available storage. The updater never deletes them.

Follow `journalctl --user -u namko-deploy.service` and the GitHub `truenas` deployment. Success requires matching live image and promoted index, public readiness and health, signed-out access rejection, the client shell and the expected APK metadata. The updater waits up to three minutes for public readiness, because Pangolin returns 503 until its next health check passes. Preparation errors retry on the next tick. Once deployment begins, a failure leaves `~/.local/state/namko-deploy/hold` (under `XDG_STATE_HOME` if set). Before migration, backup failure restarts the previous server. After migration starts the updater never attempts an automatic downgrade.

For recovery stop `namko-deploy.timer` with `systemctl --user stop`, inspect the app job and logs, and follow the recovery procedure below. Verify the backup with `sha256sum -c SHA256SUMS` inside its directory. Check the installed digest, promoted index and public endpoints before clearing the hold. Keep the timer off after a manual rollback until a compatible higher sequence is published. Then remove the hold and run `systemctl --user start namko-deploy.timer namko-deploy.service`.

## Backup and recovery

Quiesce household writes and photo uploads before snapshotting. Save the current image digest, environment and signing material in separate protected storage. Take a PostgreSQL custom-format dump with `pg_dump -U namko -Fc namko` and snapshot the photos and release volumes at the same boundary. Encrypt backups and test recovery on isolated storage. Restore with `pg_restore --exit-on-error` into an empty database, restore the matching volume snapshots and their ownership, rerun migrations, and compare the restored photo hashes with the database references before accepting traffic.

For routine rollback select the previous compatible image digest and keep the data volumes. Rehearse that binary against the migrated database first. Older images must not demote the mobile release index. Use a signed targeted rollback for compatible clients. Never contract a schema until a compatible deployment has soaked for 24 hours and the previous binary passes. The original smoke image can restore a health page only. It cannot serve household data. Keep writes stopped if a compatible binary is unavailable.

## Local verification

With pinned Bun, Node, Java and Docker, run `bun install --frozen-lockfile`, `bunx playwright install chromium` and `bun run check:changed`. The deployment smoke job compares both client shells and their assets with the production builds. Its Playwright test substitutes test identities against PGlite. The database job uses disposable PostgreSQL. `bun run smoke:recovery` exercises the bundled migrator, dump/restore and a file archive. These checks do not establish Google consent, production certificates, a signed upgrade or a TrueNAS rollback.
