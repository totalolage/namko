import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Fn from "effect/Function";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { type Locale, translate } from "../../../../packages/core/src/locale";

// Browser-to-app sign-in for the Android build. Web and PWA keep Better Auth's cookie session.
// The app sends a random state and an RFC 7636 S256 challenge. The browser completes Google
// sign-in and receives a single-use code for the verified App Link. Only the app holding the
// verifier can exchange that code, and it gets a new session separate from the browser's.

/** The verified App Link path, inside app.json's existing `/app/` filter. */
export const appLinkPath = "/app/auth/android";
export const startPath = "/android/start";
export const finishPath = "/android/finish";
export const exchangePath = "/android/exchange";

/** The browser leg spans the Google consent screen. */
export const startTtlSeconds = 600;
/** The code is only in transit to the app. */
export const codeTtlSeconds = 120;

export const startIdentifier = (id: string) => `namko-android-start:${id}`;
export const codeIdentifier = (codeHash: string) => `namko-android-code:${codeHash}`;

// RFC 7636 verifiers are 43–128 unreserved characters. State and code use the same alphabet.
const Opaque = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9\-._~]{43,128}$/));
// An S256 challenge is the unpadded base64url SHA-256 of the verifier.
const Challenge = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9\-_]{43}$/));

export const StartQuery = Schema.Struct({ state: Opaque, challenge: Challenge });
export const ExchangeBody = Schema.Struct({ code: Opaque, verifier: Opaque });
/** Better Auth appends `error` when Google or its callback fails. */
export const FinishQuery = Schema.Struct({ error: Schema.optional(Schema.String) });
export const PendingStart = Schema.fromJsonString(StartQuery);
export const PendingCode = Schema.fromJsonString(
  Schema.Struct({ userId: Schema.String, challenge: Challenge }),
);

/** WebCrypto randomness, SHA-256 and HMAC. */
export const handoffCrypto = Layer.mergeAll(
  Digest.layerWebCrypto,
  Mac.layerWebCrypto.pipe(Layer.provideMerge(SecureRandom.layerWebCrypto)),
);

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A random opaque value with 256 bits of entropy. */
export const randomOpaque = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = yield* random.randomBytes(32);
  return Base64Url.encode(bytes);
});

/** RFC 7636 S256, also used to store codes only as hashes. */
export const s256 = Effect.fn("android.s256")(function* (text: string) {
  const digest = yield* Digest.Digest;
  const hash = yield* digest.digest(Digest.sha256, utf8(text));
  return Base64Url.encode(hash);
});

export const sameSecret = (pair: { readonly left: string; readonly right: string }) =>
  Mac.timingSafeEqual(utf8(pair.left), utf8(pair.right));

/**
 * Signs a session token the way Better Auth signs its session cookie. The bearer plugin with
 * `requireSignature` accepts only signed tokens.
 */
export const signSessionToken = Effect.fn("android.signSessionToken")(function* (input: {
  readonly token: string;
  readonly secret: string;
}) {
  const mac = yield* Mac.Mac;
  const key = yield* Mac.key(Mac.hmacSha256, utf8(input.secret));
  const tag = yield* mac.sign(key, utf8(input.token));
  return `${input.token}.${Base64.encode(tag)}`;
});

export type AppReturn =
  | { readonly kind: "code"; readonly state: string; readonly code: string }
  | { readonly kind: "error"; readonly state: string; readonly error: string };

/** The https App Link that delivers the result to the app. */
export const appLinkUrl = (input: { readonly origin: string; readonly result: AppReturn }) => {
  const url = new URL(appLinkPath, input.origin);
  url.searchParams.set("state", input.result.state);
  if (input.result.kind === "code") url.searchParams.set("code", input.result.code);
  else url.searchParams.set("error", input.result.error);
  return url;
};

/**
 * Chrome stays in the browser for a link to the page's own host. An `intent:` URL pinned to the
 * package opens the app's verified https filter instead. Without the app the browser opens the
 * same https URL.
 */
export const intentUrl = (input: { readonly appLink: URL; readonly packageName: string }) => {
  const { appLink, packageName } = input;
  const fallback = encodeURIComponent(appLink.href);
  return `intent://${appLink.host}${appLink.pathname}${appLink.search}#Intent;scheme=https;package=${packageName};S.browser_fallback_url=${fallback};end`;
};

const escapeHtml = (text: string) =>
  Fn.pipe(
    text,
    Str.replaceAll("&", "&amp;"),
    Str.replaceAll("<", "&lt;"),
    Str.replaceAll(">", "&gt;"),
    Str.replaceAll('"', "&quot;"),
    Str.replaceAll("'", "&#39;"),
  );

const noStore = {
  "cache-control": "no-store",
  pragma: "no-cache",
  "referrer-policy": "no-referrer",
};

/** A script-free page whose link is the user gesture Chrome needs to open the app. */
export const returnPage = (input: {
  readonly href: string;
  readonly success: boolean;
  readonly locale: Locale;
}) => {
  const brand = translate(input.locale, "Ňamko", "Нямко");
  const open = translate(input.locale, "Otevřít Ňamko", "Відкрити Нямко");
  const message = input.success
    ? translate(
        input.locale,
        "Přihlášení je dokončené. Pokračujte v aplikaci Ňamko.",
        "Ви увійшли. Продовжуйте в застосунку Нямко.",
      )
    : translate(
        input.locale,
        "Přihlášení se nepodařilo. Vraťte se do aplikace Ňamko a zkuste to znovu.",
        "Не вдалося увійти. Поверніться до застосунку Нямко й спробуйте ще раз.",
      );
  return new Response(
    `<!doctype html><html lang="${input.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${brand}</title></head><body><p>${escapeHtml(message)}</p><p><a href="${escapeHtml(input.href)}">${open}</a></p></body></html>`,
    {
      headers: {
        ...noStore,
        "content-language": input.locale,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
};

export const redirect = (location: string) =>
  new Response(null, { status: 302, headers: { ...noStore, location } });

export const errorReply = (input: { readonly status: number; readonly error: string }) =>
  Response.json({ error: input.error }, { status: input.status, headers: noStore });

export const tokenReply = (input: { readonly token: string; readonly expiresAt: string }) =>
  Response.json(input, { headers: noStore });
