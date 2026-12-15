import * as Effect from "effect/Effect";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Request from "effect/http/HttpServerRequest";
import * as Response from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Str from "effect/String";
import * as icon from "../../../assets/namko.svg" with { type: "text" };
import { requestLocale } from "../../../packages/core/src/locale";
import { compatibility } from "./compatibility";
import { mobileReleases } from "./release/routes";

// Bun loads the text module as a namespace. The ETSX type mapper exposes its value.
const svgText = (asset: string | { readonly default: string }) =>
  Predicate.isString(asset) ? asset : asset.default;

const missing = Response.empty({ status: 404 });
const types = new Map([
  ["html", "text/html; charset=utf-8"],
  ["js", "text/javascript"],
  ["css", "text/css"],
  ["webmanifest", "application/manifest+json"],
  ["svg", "image/svg+xml"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["webp", "image/webp"],
  ["ttf", "font/ttf"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
  ["wasm", "application/wasm"],
]);
const pathOnly = /^[^?]*/;
const publicPath = /^\/(?:assets|app)\/[a-zA-Z0-9_@+./-]+$/;
const extension = /\.([a-z0-9]+)$/;
// Extensionless paths in the PWA scope are its screens, such as App Link fallbacks. Build
// output (`assets`, `_expo`) and worker records (`__namko`) are never screens.
const appScreen =
  /^\/app(?:\/(?!assets(?:\/|$))[a-zA-Z0-9-][a-zA-Z0-9_-]*(?:\/[a-zA-Z0-9_-]+)*)?\/?$/;
/** The file under `public/` that answers a GET, if any. */
export function publicFile(url: string) {
  const path = pathOnly.exec(url)?.[0] ?? "";
  if (path === "/") return "web/index.html";
  if (appScreen.test(path)) return "app/index.html";
  if (!publicPath.test(path) || Str.includes(path, "..")) return;
  return Str.startsWith(path, "/app/") ? Str.slice(path, 1) : `web${path}`;
}
const variants = new Map([
  ["web/index.html", "web/uk.html"],
  ["app/index.html", "app/uk.html"],
  ["app/manifest.webmanifest", "app/uk.webmanifest"],
]);

function localizedFile(file: string, request: Request.HttpServerRequest) {
  const alternate = variants.get(file);
  if (alternate === undefined) return { file, headers: {} };
  const locale = requestLocale({
    cookie: request.headers["cookie"] ?? "",
    languages: request.headers["accept-language"] ?? "",
  });
  return {
    file: locale === "uk" ? alternate : file,
    headers: { "content-language": locale, vary: "Accept-Language, Cookie" },
  };
}

const clients = Effect.gen(function* () {
  const platform = yield* HttpPlatform.HttpPlatform;
  const serve = Effect.gen(function* () {
    const request = yield* Request.HttpServerRequest;
    const file = publicFile(request.url);
    if (file === undefined) return missing;
    const contentType = types.get(extension.exec(file)?.[1] ?? "");
    if (contentType === undefined) return missing;
    const localized = localizedFile(file, request);
    return yield* platform
      .fileResponse(`./public/${localized.file}`, {
        contentType,
        headers: {
          ...localized.headers,
          "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
        },
      })
      .pipe(Effect.orElseSucceed(() => missing));
  });
  return Layer.mergeAll(
    HttpRouter.add("GET", "/", serve),
    HttpRouter.add("GET", "/assets/*", serve),
    HttpRouter.add("GET", "/app", serve),
    HttpRouter.add("GET", "/app/*", serve),
  );
}).pipe(Layer.unwrap);

export const routes = Layer.mergeAll(
  clients,
  mobileReleases,
  compatibility,
  HttpRouter.add(
    "GET",
    "/namko.svg",
    Response.text(svgText(icon), { contentType: "image/svg+xml" }),
  ),
  HttpRouter.add(
    "GET",
    "/api/health",
    Response.json({ service: "namko", status: "ok" }, { headers: { "cache-control": "no-store" } }),
  ),
);
