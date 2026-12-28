<img src="assets/namko.svg" width="96" height="96" alt="">

# Ňamko / Нямко

Pick meals together, check what’s missing at home and shop from a shared list that learns your route through the store.

- [Functional product specification](PRODUCT.md)
- [Technical specification](TECHNICAL.md)
- [Implementation roadmap](ROADMAP.md)
- [TrueNAS installation and recovery](deploy/README.md)
- [User flows](docs/design/flows.md) and [responsive screen gallery](docs/design/screens.html)

## Identity

Use **Ňamko** in Czech, **Нямко** in Ukrainian and **Namko** for technical references.

Both wordmarks use playful, forward-slanting orange lettering. The final **o** is a cut orange with a green leaf. The shared [app icon](assets/namko.svg) uses that orange on cream. The letters come from the earlier red [concept sheet](assets/namko-concepts.png). To redraw the wordmarks and icons, run `python3 scripts/brand/generate.py`.

Created in [T3 Code](https://t3.codes).

## Language

The website, Android download page, desktop client, PWA and browser sign-in return use the highest-ranked supported language in `Accept-Language` on first visit. Regional tags such as `uk-UA` and `cs-CZ` work. Czech is the fallback. The server sends localized HTML before JavaScript runs.

Choose **Čeština** or **Українська** on the website, at sign-in or in household settings. The browser remembers the choice for a year in a first-party `namko-locale` cookie shared by all pages on that origin. The installed PWA reads it even when the cached shell is in the other language. Android starts from the device locale and remembers its own choice on the device. Changing language leaves household data and sync history untouched.

## Development

Use Bun 1.4.2, Java 17 and Docker Compose v2.24.4 or newer. Run `bun install --frozen-lockfile` and `bun run check`. Install Chromium with `bunx playwright install chromium` before running the browser checks. See [formal checks](formal/README.md) for the model bounds.

## Local Expo clients

Use Node 24.18.0 and Bun 1.4.2. Run `bun install --frozen-lockfile` at the repository root, then `bun run --cwd apps/mobile start` for the development server.

Run `bun run check:changed` to include the Expo Android and web bundle exports. The Android bundle is not an installable APK. Local exports need no Expo login. The configuration links to [filkalny/namko](https://expo.dev/accounts/filkalny/projects/namko). OTA delivery stays disabled until the self-hosted endpoint and signing certificate are ready.

## Local desktop and database

Run `bun run dev` from the root with Docker running. It creates a disposable PostgreSQL 17 database and an Effect API on loopback, runs the Drizzle migration twice to test replay, checks readiness, then serves the landing page at [localhost:5173](http://127.0.0.1:5173). Open [/app](http://127.0.0.1:5173/app) for the installable app or [/?desktop=1](http://127.0.0.1:5173/?desktop=1) for the Effect UI desktop client. Stop with Ctrl+C. Cleanup removes only that run’s temporary database and container image. Use this environment for test data only.

The API exposes [liveness](http://127.0.0.1:8080/api/health) and [database readiness](http://127.0.0.1:8080/api/ready). Readiness checks that the seed table is accessible. An empty table is valid before setup. Without a database the application omits household routes and readiness. The seed table grants no access until the matching verified Google account signs in. See [deployment instructions](deploy/README.md) for private runtime provisioning.
