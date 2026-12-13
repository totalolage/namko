import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Str from "effect/String";

// Native bundles and their extensionless assets, maps and the worker itself are not
// part of the web build's public assets.
const excluded = [
  /^assets\/[\da-f]{32}$/u,
  /^sw\.js$/u,
  /^index\.html$/u,
  /\.map$/u,
  /^metadata\.json$/u,
  /^_expo\/static\/js\/(?!web\/)/u,
  /\.apk$/u,
];

/**
 * The URLs to precache from a web export's file list, relative to `dist`. The shell
 * (`index.html`) is cached under the scope itself after every asset is stored.
 */
export const precacheAssets = (scope: string) => (files: readonly string[]) =>
  Arr.sort(
    Arr.map(
      Arr.filter(files, (file) => !Arr.some(excluded, (pattern) => pattern.test(file))),
      (file) => `${scope}${encodeURI(Str.replaceAll("\\", "/")(file))}`,
    ),
    Order.String,
  );
