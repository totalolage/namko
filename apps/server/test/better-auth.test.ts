import { expect, test } from "bun:test";
import { AuthDatabase } from "@namko/db";
import { pgliteLayer } from "@namko/db/testing";
import { makeSignature } from "better-auth/crypto";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import { identityFor, makeAuth } from "../src/auth/better-auth";

const secret = "test-secret-that-is-long-enough-for-better-auth";

test("Better Auth stores Google users in the household schema and only trusts verified emails", async () => {
  const runtime = ManagedRuntime.make(pgliteLayer);
  try {
    const database = await runtime.runPromise(Effect.map(AuthDatabase, (db) => db));
    const auth = makeAuth({
      options: {
        baseURL: "https://namko.test",
        basePath: "/api/auth",
        secret,
        advanced: { useSecureCookies: true },
        socialProviders: { google: { clientId: "id", clientSecret: "secret" } },
      },
      database,
    });
    const context = await auth.$context;
    const signIn = async (email: string, emailVerified: boolean) => {
      const user = await context.internalAdapter.createUser(
        { email, name: "Ana", emailVerified },
        { method: "admin" },
      );
      const session = await context.internalAdapter.createSession(user.id);
      const signature = await makeSignature(session.token, secret);
      const cookie = `__Secure-better-auth.session_token=${encodeURIComponent(`${session.token}.${signature}`)}`;
      return Effect.runPromise(identityFor(auth).viewer(new Headers({ cookie })));
    };
    expect(await signIn("Ana@Example.test", true)).toEqual(
      Option.some({ userId: expect.any(String), email: "ana@example.test", name: "Ana" }),
    );
    expect(await signIn("unverified@example.test", false)).toEqual(Option.none());
    expect(await Effect.runPromise(identityFor(auth).viewer(new Headers()))).toEqual(Option.none());
    const forged = new Headers({ cookie: "__Secure-better-auth.session_token=forged.signature" });
    expect(await Effect.runPromise(identityFor(auth).viewer(forged))).toEqual(Option.none());
    const start = await auth.api.signInSocial({
      body: { provider: "google", disableRedirect: true },
    });
    expect(new URL(start.url ?? "").searchParams.get("redirect_uri")).toBe(
      "https://namko.test/api/auth/callback/google",
    );
  } finally {
    await runtime.dispose();
  }
}, 30000);
