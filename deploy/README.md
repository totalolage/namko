# Namko on TrueNAS

This first deployment runs a stateless Bun and Effect HTTP server. The Czech status page at `/` links to `GET /api/health`, which returns HTTP 200 and `{"service":"namko","status":"ok"}`. It checks the HTTP process only. The app has no user data, database, authentication, shopping UI, PWA or APK yet. Use the LAN binding for the NAS target. Only the stateless status service may be routed publicly before authentication is ready.

## Build and test

From the repository root on Linux amd64 with Bun 1.4.2, Java 17 and Docker Compose v2.24.4 or newer installed, run the same checks as CI.

```sh
bun install --frozen-lockfile
bun run check
```

The check graph bundles the server into `dist/namko.js`. The uncached Compose smoke check builds the image using only the bundle, starts it on a temporary loopback port, checks the API, page and icon, and removes the temporary project and test image. It requires a healthy container.

## Register the Custom App

The [Compose YAML](truenas.yaml) binds the household NAS address on port 31842. Change the address if installing elsewhere. The first build uses a preloaded image so no registry login or source checkout is needed on TrueNAS. Keep a copy of the image for recovery. A fresh NAS or a Docker image prune may require reloading it.

```sh
image=$(docker compose -f deploy/truenas.yaml config --images)
docker build -f deploy/Dockerfile -t "$image" dist
docker save "$image" | gzip -1 | ssh nas 'sudo -n docker load'
ssh nas 'sudo -n docker compose -p namko -f - config -q' < deploy/truenas.yaml
```

For a new installation use **Apps → Discover Apps → ⋮ → Install via YAML** on TrueNAS 25.10. Name it `namko` and paste the YAML. The [TrueNAS app.create API](https://api.truenas.com/v25.10/api_methods_app.create.html) accepts the same YAML in `custom_compose_config_string` for a custom app. Use only one registration method.

Check that Apps shows Namko running and open [the status page](http://192.168.0.254:31842/). Test the [health endpoint](http://192.168.0.254:31842/api/health) from another LAN device. For an update, choose a new image tag in the YAML, rebuild, load the image and edit the existing app. Restore the previous tag to roll back. Stop or remove the app through TrueNAS Apps.

## Household sign-in configuration

The registered origin is `https://namko.f8y.dev`. The Expo build embeds it as `extra.apiOrigin` and Compose sets `BETTER_AUTH_URL`. Better Auth uses the Google callback `https://namko.f8y.dev/api/auth/callback/google`. The server test constructs the authorization URL with temporary credentials and checks the callback without contacting Google.

Keep `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and a separate `BETTER_AUTH_SECRET` out of the image, repository and client configuration. Supply them to the authenticated server at runtime. The current smoke deployment does not mount credentials or serve sign-in routes. Keep sign-in routes disabled and credentials unmounted until persistent sessions, membership checks and HTTPS routing are in place.

## Public origin and Android links

Point the `namko` CNAME at `vps2.kalny.net`. Route `namko.f8y.dev` through the Pangolin site `truenas-gateway` to HTTP `192.168.0.254:31842`. Check `GET /api/health` for HTTP 200. Verify that TLS covers this exact hostname. The current public smoke page must stay stateless. Keep credentials and household data off that deployment.

Serve the desktop app at `/` and mount the Expo web export under `/app/` when packaging the clients. The PWA manifest uses origin-relative start and scope paths of `/app/`. Better Auth trusts the household origin and uses secure host-only cookies. No cross-origin browser API access is required. Keep OAuth callbacks outside the Android App Links filter.

Configure `ANDROID_SIGNING_SHA256` with the release signer’s uppercase, colon-separated SHA-256 certificate fingerprint. Until then `/.well-known/assetlinks.json` returns an empty list in the new server build. Check the deployed association against the signed APK before enabling verified links. Expo updates use `https://namko.f8y.dev/api/mobile/updates/manifest` and remain disabled pending signed releases.
