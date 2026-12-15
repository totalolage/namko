import * as Option from "effect/Option";
import * as Str from "effect/String";

// Links reach the Android app as https App Links under the PWA's `/app` base, or as `namko:`
// links. Expo Router strips the base only in production builds and never for the custom
// scheme, so both forms are reduced to the router path the web build also uses.

/** The PWA base. Matches app.json's `experiments.baseUrl` and the verified `/app/` filter. */
export const basePath = "/app";

const repeatedSlashes = /\/{2,}/g;
const trailingSlashes = /\/+$/;
const pathParts = /^([^?#]*)(.*)$/;
const parts = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(.*)$/i;
// Launch URLs of the development client carry their own routing.
const devClientHost = "expo-development-client";

/**
 * The router path for a link the system hands to the app. Links to the household origin and
 * `scheme:` links resolve to the same screen as the PWA URL; anything else passes unchanged.
 */
export const appPath = (input: LinkContext & { readonly url: string }) =>
  (Str.startsWith("/")(input.url)
    ? relative(input.url)
    : Option.flatMap(parse(input.url), routeOf(input))
  ).pipe(Option.getOrElse(() => input.url));

interface LinkContext {
  readonly origin: string | undefined;
  readonly scheme: string;
}

interface Link {
  readonly scheme: string;
  readonly authority: string;
  readonly path: string;
  readonly rest: string;
}

const relative = (url: string) =>
  Option.map(
    Option.fromNullishOr(pathParts.exec(url)),
    ([, path = "", rest = ""]) => stripBase(path) + rest,
  );

const routeOf = (context: LinkContext) => (link: Link) => {
  if (link.scheme === Str.toLowerCase(context.scheme)) return schemeRoute(link);
  const home = Option.map(Option.fromNullishOr(context.origin), Str.toLowerCase);
  return Option.contains(home, `${link.scheme}://${link.authority}`)
    ? Option.some(stripBase(link.path) + link.rest)
    : Option.none();
};

// `namko://plan` names the screen in the host position, `namko:///plan` in the path.
const schemeRoute = (link: Link) =>
  link.authority === devClientHost
    ? Option.none()
    : Option.some(stripBase(`${link.authority}/${link.path}`) + link.rest);

/** Removes the PWA base and duplicate or trailing slashes. Always starts with `/`. */
export const stripBase = (path: string) => {
  const collapsed = Str.replace(`/${path}`, repeatedSlashes, "/");
  const inside =
    collapsed === basePath || Str.startsWith(`${basePath}/`)(collapsed)
      ? Str.slice(collapsed, basePath.length)
      : collapsed;
  const trimmed = Str.replace(inside, trailingSlashes, "");
  return trimmed === "" ? "/" : trimmed;
};

const parse = (url: string): Option.Option<Link> =>
  Option.fromNullishOr(parts.exec(url)).pipe(
    Option.map(([, scheme = "", authority = "", path = "", rest = ""]) => ({
      scheme: Str.toLowerCase(scheme),
      authority: Str.toLowerCase(authority),
      path,
      rest,
    })),
  );
