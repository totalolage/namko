import { expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import * as ConfigProvider from "effect/ConfigProvider";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { googleConfig } from "../src/auth/google";

const Deployment = Schema.Struct({
  services: Schema.Struct({
    namko: Schema.Struct({
      environment: Schema.Struct({
        BETTER_AUTH_URL: Schema.String,
      }),
    }),
  }),
});

test("Better Auth generates the registered Google callback for the Android server", async () => {
  const root = new URL("../../../", import.meta.url);
  const compose = await Bun.file(new URL("deploy/truenas.yaml", root)).text();
  const deployment = await Schema.decodeUnknownEffect(Deployment)(Bun.YAML.parse(compose)).pipe(
    Effect.runPromise,
  );
  const { environment } = deployment.services.namko;
  const clientId = SecureRandom.uuidV4Unsafe();
  const mobile = await Bun.file(new URL("apps/mobile/app.json", root)).json();
  expect(mobile.expo.extra.apiOrigin).toBe(environment.BETTER_AUTH_URL);
  const provider = ConfigProvider.fromUnknown({
    ...environment,
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: SecureRandom.uuidV4Unsafe(),
    BETTER_AUTH_SECRET: SecureRandom.uuidV4Unsafe(),
  });
  const options = await googleConfig.parse(provider).pipe(Effect.runPromise);
  const config = options();
  expect(config.trustedOrigins).toEqual([environment.BETTER_AUTH_URL]);
  expect(config.advanced.useSecureCookies).toBe(true);
  expect(config.advanced.crossSubDomainCookies.enabled).toBe(false);
  const auth = betterAuth(config);
  const exchange = await auth.handler(
    new Request(new URL("/api/auth/android/exchange", config.baseURL).href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  );
  expect(exchange.status).toBe(400);
  expect(await exchange.json()).toMatchObject({ error: "invalid_request" });
  const result = await auth.api.signInSocial({
    body: { provider: "google", disableRedirect: true },
  });
  const target = new URL(result.url ?? "");
  expect(target.searchParams.get("redirect_uri")).toBe(
    "https://namko.f8y.dev/api/auth/callback/google",
  );
  expect(target.searchParams.get("client_id")).toBe(clientId);
  expect(Str.split(target.searchParams.get("scope") ?? "", " ").sort()).toEqual([
    "email",
    "openid",
    "profile",
  ]);
});
