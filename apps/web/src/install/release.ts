import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The fields of `GET /api/mobile/releases/latest` the install page shows (TECHNICAL.md). */
const LatestRelease = Schema.Struct({
  version: Schema.NonEmptyString,
  apkUrl: Schema.String,
  apkSha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  sizeBytes: Schema.Int.check(Schema.isGreaterThan(0)),
});

/** An APK the page may offer: a path on this origin, never a foreign URL. */
export const Offer = Schema.Struct({
  version: Schema.String,
  path: Schema.String,
  /** This origin's public latest-release feed, which update trackers poll. */
  feed: Schema.String,
  sha256: Schema.String,
  sizeBytes: Schema.Int,
});
export type Offer = typeof Offer.Type;

/** Why no APK is offered: nothing published yet, a failed lookup, or an offer the page refuses. */
export const Missing = Schema.Literals(["none", "unreachable", "invalid"]);
export type Missing = typeof Missing.Type;

export const Availability = Schema.Union([
  Schema.TaggedStruct("Available", { offer: Offer }),
  Schema.TaggedStruct("Unavailable", { reason: Missing }),
]);
export type Availability = typeof Availability.Type;

export const unavailable = (reason: Missing): Availability => ({ _tag: "Unavailable", reason });

const latestPath = "/api/mobile/releases/latest";
const decode = Schema.decodeUnknownOption(LatestRelease);
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** HTTPS, or plain HTTP only on a loopback host for local deployments. */
const secure = (url: URL) =>
  url.protocol === "https:" || (url.protocol === "http:" && loopback.has(url.hostname));

const parse = (href: string) => (URL.canParse(href) ? Option.some(new URL(href)) : Option.none());

/** Exactly `path` on `origin`, with nothing that could redirect or carry credentials. */
const exactly = (url: URL, origin: string, path: string) =>
  secure(url) &&
  url.origin === origin &&
  url.pathname === path &&
  url.search === "" &&
  url.hash === "" &&
  url.username === "" &&
  url.password === "";

/**
 * Judges a latest-release response for the page at `origin`. A 404 means no release yet.
 * The APK must be the release's own download route on this secure origin.
 */
export const judge = ({
  origin,
  status,
  body,
}: {
  readonly origin: string;
  readonly status: number;
  readonly body: unknown;
}): Availability => {
  if (status === 404) return unavailable("none");
  if (status < 200 || status >= 300) return unavailable("unreachable");
  const release = decode(body);
  if (Option.isNone(release)) return unavailable("invalid");
  const { version, apkUrl, apkSha256, sizeBytes } = release.value;
  const path = `/api/mobile/releases/${encodeURIComponent(version)}/apk`;
  return Option.exists(parse(apkUrl), (url) => exactly(url, origin, path))
    ? {
        _tag: "Available",
        offer: { version, path, feed: `${origin}${latestPath}`, sha256: apkSha256, sizeBytes },
      }
    : unavailable("invalid");
};

/** This origin's public release lookup. It never fails: a failed lookup is unavailable. */
export class Releases extends Context.Service<
  Releases,
  { readonly latest: Effect.Effect<Availability> }
>()("@namko/web/install/release/Releases") {}
