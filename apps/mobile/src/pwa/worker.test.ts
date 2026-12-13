import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { precacheAssets } from "./precache";
import { registerWorker } from "./register";
import { type Build, type CacheLike, type CachesLike, cacheName, worker } from "./worker";

const origin = "https://h.example";
const path = (request: Request | string) =>
  new URL(request instanceof Request ? request.url : request, origin).pathname;

/** A server whose files can change between releases and that can go offline. */
function network() {
  const files = new Map<string, string>();
  const log: string[] = [];
  let online = true;
  const fetch = (request: Request | string) => {
    const at = path(request);
    log.push(at);
    if (!online) return Promise.reject(new TypeError("offline"));
    const body = files.get(at);
    return Promise.resolve(
      new Response(body ?? "missing", { status: body === undefined ? 404 : 200 }),
    );
  };
  return {
    files,
    log,
    fetch,
    offline: () => {
      online = false;
    },
    online: () => {
      online = true;
    },
  };
}

/** An in-memory Cache API with `add` semantics: non-OK responses reject. */
function storage(net: ReturnType<typeof network>): CachesLike & { readonly names: () => string[] } {
  const caches = new Map<string, Map<string, Response>>();
  const open = (name: string): Promise<CacheLike> => {
    const entries = caches.get(name) ?? new Map<string, Response>();
    caches.set(name, entries);
    const store = (at: string, response: Response) => {
      entries.set(at, response);
    };
    return Promise.resolve({
      add: (request: string) =>
        net
          .fetch(request)
          .then((response) =>
            response.ok
              ? store(path(request), response)
              : Promise.reject(new TypeError(`${response.status}`)),
          ),
      put: (request: string, response: Response) => Promise.resolve(store(path(request), response)),
      match: (request: Request | string) => Promise.resolve(entries.get(path(request))?.clone()),
    });
  };
  return {
    open,
    keys: () => Promise.resolve([...caches.keys()]),
    delete: (name: string) => Promise.resolve(caches.delete(name)),
    match: (request, options) =>
      Promise.resolve(caches.get(options.cacheName)?.get(path(request))?.clone()),
    names: () => Arr.sort([...caches.keys()], Order.String),
  };
}

function release(
  net: ReturnType<typeof network>,
  version: string,
  chunks: readonly string[],
): Build {
  net.files.set("/app/", `<html>${version}</html>`);
  for (const chunk of chunks) net.files.set(chunk, `${version}:${chunk}`);
  return { version, scope: "/app/", assets: chunks };
}

const navigate = (url: string) => new Request(`${origin}${url}`, { mode: "navigate" });
const asset = (url: string) => new Request(`${origin}${url}`);

describe("PWA service worker", () => {
  test("precaches every asset before the shell and serves the shell offline", async () => {
    const net = network();
    const caches = storage(net);
    const v1 = release(net, "v1", [
      "/app/_expo/static/js/web/entry-1.js",
      "/app/_expo/static/js/web/lazy-1.js",
    ]);
    const sw = worker({ env: { caches, fetch: net.fetch, origin }, build: v1 });
    await sw.install();
    expect(net.log).toEqual([
      "/app/_expo/static/js/web/entry-1.js",
      "/app/_expo/static/js/web/lazy-1.js",
      "/app/",
    ]);
    await sw.activate();
    net.offline();
    expect(await (await sw.respond(navigate("/app/recipes"))).text()).toBe("<html>v1</html>");
    expect(await (await sw.respond(asset("/app/_expo/static/js/web/lazy-1.js"))).text()).toContain(
      "v1:",
    );
  });

  test("replaces the cache while a tab on the previous build still loads its lazy chunks", async () => {
    const net = network();
    const caches = storage(net);
    const env = { caches, fetch: net.fetch, origin };
    const v1 = release(net, "v1", ["/app/entry-1.js", "/app/lazy-1.js", "/app/namko.svg"]);
    const first = worker({ env, build: v1 });
    await first.install();
    await first.activate();
    // A tab keeps running v1 while the server moves to v2 and drops v1's files.
    net.files.clear();
    const v2 = release(net, "v2", ["/app/entry-2.js", "/app/lazy-2.js", "/app/namko.svg"]);
    const second = worker({ env, build: v2 });
    await second.install();
    await second.activate();
    expect(caches.names()).toEqual([cacheName(v1), cacheName(v2)]);
    net.offline();
    expect(await (await second.respond(asset("/app/namko.svg"))).text()).toBe("v2:/app/namko.svg");
    expect(await (await second.respond(asset("/app/lazy-1.js"))).text()).toBe("v1:/app/lazy-1.js");
    expect(await (await second.respond(navigate("/app/"))).text()).toBe("<html>v2</html>");
    // The next release removes only the stale Namko cache, never other apps' caches.
    net.online();
    await caches.open("other-app");
    const v3 = release(net, "v3", ["/app/entry-3.js"]);
    const third = worker({ env, build: v3 });
    await third.install();
    await third.activate();
    expect(caches.names()).toEqual([cacheName(v2), cacheName(v3), "other-app"]);
  });

  test("an incomplete build never activates and its partial cache is removed later", async () => {
    const net = network();
    const caches = storage(net);
    const env = { caches, fetch: net.fetch, origin };
    const v1 = release(net, "v1", ["/app/entry-1.js"]);
    const first = worker({ env, build: v1 });
    await first.install();
    await first.activate();
    const broken = {
      version: "v2",
      scope: "/app/",
      assets: ["/app/entry-2.js", "/app/missing.js"],
    };
    net.files.set("/app/entry-2.js", "v2");
    net.log.length = 0;
    await expect(worker({ env, build: broken }).install()).rejects.toThrow("404");
    expect(net.log).not.toContain("/app/");
    net.files.delete("/app/entry-2.js");
    expect((await first.respond(asset("/app/entry-2.js"))).status).toBe(404);
    expect(await (await first.respond(navigate("/app/"))).text()).toBe("<html>v1</html>");
    const v3 = release(net, "v3", ["/app/entry-3.js"]);
    const third = worker({ env, build: v3 });
    await third.install();
    await third.activate();
    expect(caches.names()).toEqual([cacheName(v1), cacheName(v3)]);
  });

  test("never handles API, foreign or non-GET requests and never caches network responses", async () => {
    const net = network();
    const caches = storage(net);
    const build = release(net, "v1", []);
    const sw = worker({ env: { caches, fetch: net.fetch, origin }, build });
    expect(sw.handles(asset("/api/sync/pull?membership=m"))).toBe(false);
    expect(sw.handles(asset("/api/photos/p"))).toBe(false);
    expect(sw.handles(new Request("https://evil.example/app/x.js"))).toBe(false);
    expect(sw.handles(new Request(`${origin}/app/x`, { method: "POST" }))).toBe(false);
    expect(sw.handles(asset("/app/x.js"))).toBe(true);
    net.files.set("/app/late.js", "late");
    expect(await (await sw.respond(asset("/app/late.js"))).text()).toBe("late");
    expect(caches.names()).toEqual([]);
    expect(await (await sw.respond(navigate("/app/"))).text()).toBe("<html>v1</html>");
  });
});

describe("precache list and registration", () => {
  test("includes web assets and lazy chunks, excluding native bundles, maps and the shell", () => {
    expect(
      precacheAssets("/app/")([
        "index.html",
        "sw.js",
        "metadata.json",
        "favicon.ico",
        "manifest.webmanifest",
        "_expo/static/js/web/entry-abc.js",
        "_expo/static/js/web/entry-abc.js.map",
        "_expo/static/js/web/recipes-def.js",
        "_expo/static/js/android/entry-123.hbc",
        "_expo/static/css/global-1.css",
        "assets/node_modules/x/icon.png",
        "assets/0123456789abcdef0123456789abcdef",
        "assets/node_modules/.bun/react-native+x@1/node_modules/a b.png",
      ]),
    ).toEqual([
      "/app/_expo/static/css/global-1.css",
      "/app/_expo/static/js/web/entry-abc.js",
      "/app/_expo/static/js/web/recipes-def.js",
      "/app/assets/node_modules/.bun/react-native+x@1/node_modules/a%20b.png",
      "/app/assets/node_modules/x/icon.png",
      "/app/favicon.ico",
      "/app/manifest.webmanifest",
    ]);
  });

  test("registers only for the production web build and tolerates failure", async () => {
    const calls: string[] = [];
    const serviceWorker = {
      register: (url: string, options: { readonly scope: string }) => {
        calls.push(`${url} ${options.scope}`);
        return Promise.reject(new Error("blocked"));
      },
    };
    expect(registerWorker("/app/")({ os: "android", dev: false, serviceWorker })).toBe(false);
    expect(registerWorker("/app/")({ os: "web", dev: true, serviceWorker })).toBe(false);
    expect(registerWorker("/app/")({ os: "web", dev: false, serviceWorker: undefined })).toBe(
      false,
    );
    expect(registerWorker("/app/")({ os: "web", dev: false, serviceWorker })).toBe(true);
    await Bun.sleep(0);
    expect(calls).toEqual(["/app/sw.js /app/"]);
  });
});
