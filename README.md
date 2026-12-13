<img src="assets/namko.svg" width="96" height="96" alt="">

# Ňamko / Нямко

Pick meals together, check what’s missing at home and shop from a shared list that learns your route through the store.

- [Functional product specification](PRODUCT.md)
- [Technical specification](TECHNICAL.md)
- [Implementation roadmap](ROADMAP.md)
- [Minimal TrueNAS deployment](deploy/README.md)
- [User flows](docs/design/flows.md) and [responsive screen gallery](docs/design/screens.html)

## Identity

Use **Ňamko** in Czech, **Нямко** in Ukrainian and **Namko** for technical references.

Both wordmarks use playful, forward-slanting red lettering. The final **o** doubles as a piece of fruit with a green leaf. The shared [app icon](assets/namko.svg) uses that red **o** on cream, as shown on the left of the [concept sheet](assets/namko-concepts.png).

Created in [T3 Code](https://t3.codes).

## Development

Use Bun 1.4.2, Java 17 and Docker Compose v2.24.4 or newer. Run `bun install --frozen-lockfile` and `bun run check`. The current code includes a minimal HTTP server, shopping journal prototype and verification harness. See [formal checks](formal/README.md) for the model bounds.

## Local Expo shell

Use Node 24.18.0 and Bun 1.4.2. Run `bun install --frozen-lockfile` at the repository root, then `bun run --cwd apps/mobile start` for the development server. The Czech landing screen is a scaffold. It has no sign-in, synced data or offline service worker yet.

Run `bun run check:changed` to include the Expo Android and web bundle exports. The Android bundle is not an installable APK. Local exports need no Expo login. The configuration links to [filkalny/namko](https://expo.dev/accounts/filkalny/projects/namko). OTA delivery stays disabled until the self-hosted endpoint and signing certificate are ready.

## Local desktop and database

Run `bun run dev` from the root with Docker running. It creates a disposable PostgreSQL 17 database and an Effect API on loopback, runs the Drizzle migration twice to test replay, checks readiness, then starts the Effect UI desktop client at [localhost:5173](http://127.0.0.1:5173). Stop with Ctrl+C. Cleanup removes only that run’s temporary database and container image. Use this environment for test data only.

The API exposes [liveness](http://127.0.0.1:8080/api/health) and [database readiness](http://127.0.0.1:8080/api/ready). Readiness checks that the seed table is accessible. An empty table is valid before setup. The status-only TrueNAS image runs without a database and omits the readiness route. The seed table does not grant access by itself. Google authentication and membership activation still need integration.
