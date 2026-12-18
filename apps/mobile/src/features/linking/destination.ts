import * as Str from "effect/String";
import { appPath } from "./app-path";

// Only static destinations survive sign-in. Never forward a query, OAuth code or another origin.
const suffix = /[?#]/;
export function destination({ url, origin }: { readonly url: string; readonly origin: string }) {
  const path = Str.split(appPath({ url, origin, scheme: "namko" }), suffix)[0];
  switch (path) {
    case "/list":
    case "/plan":
    case "/restock":
    case "/cooking":
    case "/household":
    case "/history":
    case "/add":
    case "/sync":
      return path;
    default:
      return "/";
  }
}
