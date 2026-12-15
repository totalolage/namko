import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { bearer } from "better-auth/plugins/bearer";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { androidHandoff } from "../src/auth/android-handoff";
import { appLinkPath } from "../src/auth/android-protocol";

const origin = "https://namko.test";
const packageName = "net.kalny.namko";
const googleUser = { email: "Eva@Example.cz", verified: true };

// Google's token endpoint is the only network call in the flow. User info comes from
// `getUserInfo` below, so no ID token is decoded.
const fetchSpy = spyOn(globalThis, "fetch");
beforeAll(() => {
  const token = async () =>
    Response.json({ access_token: "google-access", token_type: "Bearer", expires_in: 3600 });
  fetchSpy.mockImplementation(Object.assign(token, { preconnect: () => undefined }));
});
afterAll(() => fetchSpy.mockRestore());

interface Row {
  identifier?: string;
  value?: string;
  expiresAt?: Date;
}

const makeAuth = () => {
  const rows = (): Row[] => [];
  const db = { user: rows(), session: rows(), account: rows(), verification: rows() };
  const auth = betterAuth({
    baseURL: origin,
    basePath: "/api/auth",
    secret: "test-secret-that-is-long-enough-for-better-auth",
    trustedOrigins: [origin],
    advanced: { useSecureCookies: true },
    database: memoryAdapter(db),
    logger: { disabled: true },
    socialProviders: {
      google: {
        clientId: "client",
        clientSecret: "secret",
        getUserInfo: async () => ({
          user: {
            email: googleUser.email,
            name: "Eva",
            emailVerified: googleUser.verified,
          },
          data: {
            aud: "client",
            azp: "client",
            email: googleUser.email,
            email_verified: googleUser.verified,
            exp: 0,
            iat: 0,
            iss: "https://accounts.google.com",
            family_name: "",
            given_name: "Eva",
            name: "Eva",
            picture: "",
            sub: "google-1",
          },
        }),
      },
    },
    plugins: [bearer({ requireSignature: true }), androidHandoff({ packageName })],
  });
  return { auth, db };
};

type Auth = ReturnType<typeof makeAuth>["auth"];

const decode =
  <A, I>(schema: Schema.Codec<A, I>) =>
  async (response: Response) =>
    Effect.runPromise(Schema.decodeUnknownEffect(schema)(await response.json()));
const TokenReply = decode(Schema.Struct({ token: Schema.String, expiresAt: Schema.String }));
const ErrorReply = decode(Schema.Struct({ error: Schema.String }));
const WebSession = decode(Schema.Struct({ user: Schema.Struct({ email: Schema.String }) }));
const jsonText = (value: Schema.Json) =>
  Effect.runPromise(Schema.encodeEffect(Schema.fromJsonString(Schema.Json))(value));

/** A browser: follows no redirects on its own and keeps cookies like Chrome would. */
const browser = (auth: Auth, languages = "cs") => {
  const jar = new Map<string, string>();
  const store = (header: string) => {
    const [pair, ...attributes] = Str.split(header, ";");
    const at = Option.getOrElse(Str.indexOf("=")(pair), () => 0);
    const name = Str.slice(0, at)(pair);
    if (Arr.some(attributes, (part) => expiredPattern.test(part))) jar.delete(name);
    else jar.set(name, Str.slice(at + 1)(pair));
  };
  const get = async (path: string) => {
    const cookie = Arr.join(
      Arr.map([...jar], ([name, value]) => `${name}=${value}`),
      "; ",
    );
    const response = await auth.handler(
      new Request(`${origin}${path}`, { headers: { cookie, "accept-language": languages } }),
    );
    Arr.forEach(response.headers.getSetCookie(), store);
    return response;
  };
  return { get, jar };
};

const s256 = async (text: string) =>
  Base64Url.encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  );

/** The app's half: a fresh state and PKCE pair. */
const appRequest = async () => {
  const verifier = Base64Url.encode(crypto.getRandomValues(new Uint8Array(32)));
  const state = Base64Url.encode(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, state, challenge: await s256(verifier) };
};

const startUrl = (request: { readonly state: string; readonly challenge: string }) =>
  `/api/auth/android/start?state=${request.state}&challenge=${request.challenge}`;

const hrefPattern = /href="([^"]+)"/;
const fallbackPattern = /S\.browser_fallback_url=([^;]+);/;
const expiredPattern = /^\s*max-age=0$/i;

/** Runs the browser leg through Google's redirect back to the finish page. */
const signInInBrowser = async (
  auth: Auth,
  request: { readonly state: string; readonly challenge: string },
  languages = "cs",
) => {
  const page = browser(auth, languages);
  const started = await page.get(startUrl(request));
  const google = new URL(started.headers.get("location") ?? "");
  const callback = await page.get(
    `/api/auth/callback/google?code=google-code&state=${google.searchParams.get("state")}`,
  );
  const finish = new URL(callback.headers.get("location") ?? "", origin);
  const finished = await page.get(finish.pathname + finish.search);
  return { page, started, google, finish, finished };
};

/** Reads the intent URL and its https App Link out of the finish page. */
const appLink = async (response: Response) => {
  const html = await response.text();
  const href = Str.replaceAll("&amp;", "&")(hrefPattern.exec(html)?.[1] ?? "");
  const fallback = decodeURIComponent(fallbackPattern.exec(href)?.[1] ?? "");
  const link = new URL(fallback);
  return { href, link, params: link.searchParams };
};

const exchange = async (auth: Auth, body: Schema.Json) =>
  auth.handler(
    new Request(`${origin}/api/auth/android/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: await jsonText(body),
    }),
  );

const signedIn = async (auth: Auth) => {
  const request = await appRequest();
  const { page, finished } = await signInInBrowser(auth, request);
  const { params } = await appLink(finished);
  const code = params.get("code") ?? "";
  return { request, page, params, code };
};

const bearerSession = (auth: Auth, token: string) =>
  auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${token}` }) });

describe("Android sign-in handoff", () => {
  test("the browser goes through Google and returns to the app's verified App Link", async () => {
    const { auth } = makeAuth();
    const request = await appRequest();
    const { started, google, finish, finished } = await signInInBrowser(auth, request);
    expect(started.status).toBe(302);
    expect(google.origin).toBe("https://accounts.google.com");
    expect(google.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/callback/google`);
    expect(finish.pathname).toBe("/api/auth/android/finish");
    expect(finished.status).toBe(200);
    expect(finished.headers.get("cache-control")).toBe("no-store");
    expect(finished.headers.get("content-security-policy")).toContain("default-src 'none'");
    const { href, link } = await appLink(finished);
    expect(href).toStartWith("intent://namko.test/app/auth/android?");
    expect(href).toContain(`#Intent;scheme=https;package=${packageName};`);
    expect(link.origin + link.pathname).toBe(`${origin}${appLinkPath}`);
    expect(`intent://${link.host}${link.pathname}${link.search}`).toBe(Str.split(href, "#")[0]);
  });

  test("the return page uses the preferred browser language", async () => {
    const { auth } = makeAuth();
    const { finished } = await signInInBrowser(
      auth,
      await appRequest(),
      "en, uk-UA;q=0.8, cs;q=0.5",
    );
    expect(finished.headers.get("content-language")).toBe("uk");
    const html = await finished.text();
    expect(html).toContain('<html lang="uk">');
    expect(html).toContain("Відкрити Нямко");
    expect(html).toContain("Ви увійшли");
  });

  test("hands a separate, signed bearer session to the app holding the verifier", async () => {
    const { auth, db } = makeAuth();
    const { request, page, params, code } = await signedIn(auth);
    expect(params.get("state")).toBe(request.state);
    expect(params.has("error")).toBe(false);
    expect(Arr.some([...page.jar.keys()], Str.includes("android_handoff"))).toBe(false);

    const reply = await exchange(auth, { code, verifier: request.verifier });
    expect(reply.status).toBe(200);
    expect(reply.headers.get("set-cookie")).toBeNull();
    const { token, expiresAt } = await TokenReply(reply);
    expect(DateTime.isFutureUnsafe(DateTime.makeUnsafe(expiresAt))).toBe(true);

    const session = await bearerSession(auth, token);
    expect(session?.user.email).toBe("eva@example.cz");
    expect(session?.user.emailVerified).toBe(true);
    const browserCookie = Arr.findFirst([...page.jar], ([name]) =>
      Str.includes("session_token")(name),
    );
    expect(Option.isSome(browserCookie)).toBe(true);
    const browserToken = Option.match(browserCookie, {
      onNone: () => "",
      onSome: ([, value]) => Str.split(decodeURIComponent(value), ".")[0],
    });
    expect(session?.session.token).not.toBe(browserToken);
    expect(db.session).toHaveLength(2);

    // Codes are single use and stored only as hashes.
    const stored = Arr.map(db.verification, (row) => `${row.identifier} ${row.value}`);
    expect(Arr.some(stored, Str.includes(code))).toBe(false);
    const replay = await exchange(auth, { code, verifier: request.verifier });
    expect(replay.status).toBe(400);
    expect(await ErrorReply(replay)).toEqual({ error: "invalid_grant" });
  });

  test("signing out on Android revokes only the app's session", async () => {
    const { auth } = makeAuth();
    const { request, page, code } = await signedIn(auth);
    const { token } = await TokenReply(await exchange(auth, { code, verifier: request.verifier }));
    const out = await auth.handler(
      new Request(`${origin}/api/auth/sign-out`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(out.status).toBe(200);
    expect(await bearerSession(auth, token)).toBeNull();
    const web = await WebSession(await page.get("/api/auth/get-session"));
    expect(web.user.email).toBe("eva@example.cz");
  });

  test("the bearer plugin rejects an unsigned or forged session token", async () => {
    const { auth } = makeAuth();
    const { request, code } = await signedIn(auth);
    const { token } = await TokenReply(await exchange(auth, { code, verifier: request.verifier }));
    const [raw] = Str.split(token, ".");
    expect(await bearerSession(auth, raw)).toBeNull();
    expect(await bearerSession(auth, `${raw}.AAAA`)).toBeNull();
  });

  test("a wrong verifier burns the code", async () => {
    const { auth } = makeAuth();
    const { request, code } = await signedIn(auth);
    const other = await appRequest();
    expect((await exchange(auth, { code, verifier: other.verifier })).status).toBe(400);
    expect((await exchange(auth, { code, verifier: request.verifier })).status).toBe(400);
  });

  test("an expired code is refused", async () => {
    const { auth, db } = makeAuth();
    const { request, code } = await signedIn(auth);
    const past = DateTime.toDateUtc(DateTime.makeUnsafe(0));
    Arr.forEach(db.verification, (row) => {
      row.expiresAt = past;
    });
    expect((await exchange(auth, { code, verifier: request.verifier })).status).toBe(400);
  });

  test("finish refuses a browser without a live binding", async () => {
    const { auth } = makeAuth();
    const { page } = await signedIn(auth);
    // The browser consumed its binding on the first visit.
    const again = await page.get("/api/auth/android/finish");
    expect(again.status).toBe(400);
    expect(await ErrorReply(again)).toEqual({ error: "handoff_expired" });
    expect((await browser(auth).get("/api/auth/android/finish")).status).toBe(400);
  });

  test("a Google failure returns an error to the app, not a code", async () => {
    const { auth } = makeAuth();
    const request = await appRequest();
    const page = browser(auth);
    expect((await page.get(startUrl(request))).status).toBe(302);
    const { params: denied } = await appLink(
      await page.get("/api/auth/android/finish?error=access_denied"),
    );
    expect(denied.get("error")).toBe("access_denied");
    expect(denied.get("state")).toBe(request.state);
    expect(denied.has("code")).toBe(false);
  });

  test("an unverified Google email never reaches the app", async () => {
    const { auth } = makeAuth();
    googleUser.verified = false;
    const result = await signedIn(auth).finally(() => {
      googleUser.verified = true;
    });
    expect(result.params.has("code")).toBe(false);
    expect(result.params.get("state")).toBe(result.request.state);
  });

  test("start rejects malformed state and challenges", async () => {
    const { auth } = makeAuth();
    const page = browser(auth);
    const valid = await appRequest();
    const paths = [
      "/api/auth/android/start",
      startUrl({ state: "short", challenge: valid.challenge }),
      startUrl({ state: valid.state, challenge: `${valid.challenge}A` }),
      startUrl({ state: valid.state, challenge: Str.padEnd(43, "a")("%3Cscript%3E") }),
    ];
    const statuses = await Promise.all(Arr.map(paths, (path) => page.get(path)));
    expect(Arr.map(statuses, (response) => response.status)).toEqual([400, 400, 400, 400]);
    expect(page.jar.size).toBe(0);
    expect((await exchange(auth, { code: "x" })).status).toBe(400);
  });
});
