# Android sign-in

The web UI and PWA use Better Auth's session cookie. The Android app signs in through the browser and keeps its own bearer session in SecureStore. The two sessions are separate rows in Better Auth's `session` table. Signing out on one does not sign out the other.

The return page uses the browser’s saved language or its `Accept-Language` header. The Android app keeps its own language preference.

## Flow

1. The app creates a random `state` and an RFC 7636 verifier. It stores both in SecureStore and opens `GET /api/auth/android/start?state&challenge` in the browser. The challenge is the S256 hash of the verifier.
2. `start` stores `{state, challenge}` in Better Auth's `verification` table for 10 minutes. It binds the browser with a signed `android_handoff` cookie. It then starts Google sign-in through Better Auth's own `generateState`, which provides OAuth state, PKCE and the nonce. Its callback and error URLs point to `/api/auth/android/finish`.
3. Google returns to `/api/auth/callback/google`. Better Auth creates the browser's session and redirects to `finish`.
4. `finish` consumes the browser binding once. It requires a provider-verified email. It then stores a 2-minute code as `SHA-256(code)` together with `{userId, challenge}`. Finally it renders a script-free, `no-store` page with one link: `intent://<host>/app/auth/android?state&code#Intent;scheme=https;package=net.kalny.namko;S.browser_fallback_url=…;end`. Chrome stays in the tab for a link to the page's own host, so the intent targets the package explicitly. The user's tap is the gesture Chrome requires. A Google error or an unverified email returns `error` instead of `code`.
5. Android delivers `https://<origin>/app/auth/android?…` to the app through the App Link filter for `/app/`, which requires the deployed signing certificate. The app checks that the URL has its origin and path. It compares `state` in constant time with the pending attempt. Then it calls `POST /api/auth/android/exchange {code, verifier}` without cookies.
6. `exchange` consumes the code atomically. It checks `S256(verifier)` against the stored challenge in constant time and checks the user's email is still verified. Then it creates a new session with `internalAdapter.createSession`. It returns `{token, expiresAt}`, where `token` is the session token signed the same way Better Auth signs its cookie. A failed check still burns the code.
7. The app stores the token in SecureStore with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. It sends `Authorization: Bearer <token>` only to `https://<origin>/api/…`. `bearer({ requireSignature: true })` turns that header into the session cookie server-side, so `identityFor`'s `getSession` sees it unchanged.

A link the app did not start fails the state check and leaves the real pending attempt in place. A stolen code is useless without the verifier, which never leaves the device.

## Files

| File | Role |
| --- | --- |
| `apps/server/src/auth/android-protocol.ts` | Paths, TTLs, schemas, S256, token signing, App Link and intent URLs, the return page |
| `apps/server/src/auth/android-handoff.ts` | Better Auth plugin `androidHandoff({ packageName })` with the three endpoints. Its `ManagedRuntime` provides WebCrypto randomness, SHA-256 and HMAC |
| `apps/server/test/android-handoff.test.ts` | Full flow through `auth.handler` with the memory adapter and a stubbed Google token endpoint |
| `apps/mobile/src/features/session/android-handoff.ts` | `beginAndroidSignIn`, `readReturn`, `completeAndroidSignIn`, `androidSession`, `androidAuthHeaders`, `forgetAndroidSession`, `signOutAndroid`, `androidBearerHttp(origin)`, the `SecretStore` service |
| `apps/mobile/src/features/session/android-secure-store.ts` | `secureStoreLayer` over expo-secure-store |
| `apps/mobile/src/features/session/android-*.test.ts` | Behavior with in-memory SecureStore, WebCrypto and a fetch double; the adapter against a mocked native module |

## Integration

The server registers the bearer plugin and Android handoff in `apps/server/src/auth/google.ts`. Set `ANDROID_SIGNING_SHA256` to the release certificate fingerprint and verify the App Link against the trusted origin before login. The Android package name comes from the Expo configuration.

In `apps/mobile/src/runtime/request-intent.ts` the platform runtime supplies Expo Crypto for SHA-256 and secure random bytes on Android. The sign-in provider opens the system browser. SessionGate handles both the initial URL and a return while running, then rechecks household membership. The bearer client forgets a rejected session on a 401 only when the stored token still matches that request.

Run `bun test apps/server/test/android-handoff.test.ts apps/server/test/google.test.ts apps/mobile/src/features/session` for the synthetic provider and storage checks.

## Gaps

- Nothing has run on a device. Before relying on this, check App Link verification, Chrome's handling of the intent link, expo-router's route for `/app/auth/android`, SecureStore and expo-crypto on a release APK.
- Live Google was not exercised. The tests stub the token endpoint and user info.
- Android requests use the fetch credential mode `omit`. Verify cookie behavior on a release build.
- Offline sign-out leaves the server session valid until it expires.
- Start and code rows that are never used expire but are not deleted by this plugin. I did not check whether Better Auth's own cleanup removes expired verification rows.
