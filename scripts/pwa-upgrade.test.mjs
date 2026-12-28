import { test } from "bun:test";
import { strict as assert } from "node:assert/strict";
import { chromium } from "playwright";

// Exercise the production worker in an actual browser with a changing loopback origin.
async function release(version) {
  const assets = ["/app/icon.svg", `/app/${version}.js`];
  if (version === "broken") assets.push("/app/missing.js");
  const build = { version, scope: "/app/", assets };
  const bundle = await Bun.build({
    entrypoints: ["apps/mobile/src/pwa/sw.ts"],
    target: "browser",
    minify: true,
    define: { NAMKO_BUILD: JSON.stringify(build) },
  });
  if (!bundle.success) throw new AggregateError(bundle.logs, "Unable to bundle the service worker");
  return { version, script: await bundle.outputs[0].text() };
}

test("a failed PWA install preserves the old shell until a complete release activates", async () => {
  let active = await release("first");
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      const headers = { "cache-control": "no-store" };
      if (pathname === "/app/sw.js")
        return new Response(active.script, {
          headers: { ...headers, "content-type": "application/javascript" },
        });
      if (
        pathname === "/app/" ||
        pathname === "/app/icon.svg" ||
        pathname === `/app/${active.version}.js`
      )
        return new Response(active.version, { headers });
      return new Response(null, { status: 404 });
    },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(new URL("/app/", server.url).href);
    await page.evaluate(() => navigator.serviceWorker.register("/app/sw.js").then(() => true));
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const update = () =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const finished = new Promise((resolve) => {
          registration.addEventListener(
            "updatefound",
            () => {
              const candidate = registration.installing;
              candidate.addEventListener("statechange", () => {
                if (candidate.state === "activated" || candidate.state === "redundant")
                  resolve(candidate.state);
              });
            },
            { once: true },
          );
        });
        await registration.update();
        return finished;
      });
    const read = (file) => page.evaluate(async (name) => (await fetch(name)).text(), file);
    active = await release("broken");
    assert.equal(await update(), "redundant");
    assert.equal(await read("icon.svg"), "first");
    await page.context().setOffline(true);
    await page.reload();
    assert.equal(await page.locator("body").textContent(), "first");
    await page.context().setOffline(false);
    active = await release("second");
    assert.equal(await update(), "activated");
    await page.context().setOffline(true);
    assert.equal(await read("icon.svg"), "second");
    assert.equal(await read("first.js"), "first");
    await page.reload();
    assert.equal(await page.locator("body").textContent(), "second");
    assert.deepEqual(await page.evaluate(() => caches.keys()), ["namko-first", "namko-second"]);
  } finally {
    await browser.close();
    server.stop(true);
  }
}, 45000);

// The page exposes the app's own updater, bundled as an outdated build would ship it.
async function updater() {
  const entry = `${process.cwd()}/apps/mobile/src/pwa/update-page.ts`;
  const bundle = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    files: {
      [entry]: `import * as Effect from "effect/Effect";
        import { updateAndReload } from "./update";
        globalThis.updateApp = () => Effect.runPromise(updateAndReload({
          scope: "/app/",
          serviceWorker: navigator.serviceWorker,
          reload: () => location.reload(),
        }));`,
    },
  });
  if (!bundle.success) throw new AggregateError(bundle.logs, "Unable to bundle the updater");
  return bundle.outputs[0].text();
}

test("updating waits for a slow install, where a plain reload reopens the old build", async () => {
  const script = await updater();
  let active = await release("first");
  const requested = Promise.withResolvers();
  const download = Promise.withResolvers();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const javascript = { "cache-control": "no-store", "content-type": "text/javascript" };
      if (pathname === "/app/sw.js") return new Response(active.script, { headers: javascript });
      if (pathname === "/updater.js") return new Response(script, { headers: javascript });
      if (pathname === "/app/second.js") {
        requested.resolve();
        await download.promise;
      }
      if (pathname !== "/app/") return new Response(active.version);
      return new Response(`<p>${active.version}</p><script src="/updater.js"></script>`, {
        headers: { "cache-control": "no-store", "content-type": "text/html" },
      });
    },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(new URL("/app/", server.url).href);
    await page.evaluate(() => navigator.serviceWorker.register("/app/sw.js").then(() => true));
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    active = await release("second");
    await page.evaluate(() =>
      navigator.serviceWorker.ready.then((registration) => registration.update()).then(() => true),
    );
    await requested.promise;
    await page.reload();
    assert.equal(await page.locator("p").textContent(), "first");
    await page.evaluate(() => {
      globalThis.updateApp();
    });
    await Bun.sleep(500);
    assert.equal(await page.locator("p").textContent(), "first");
    download.resolve();
    await page.locator("p", { hasText: "second" }).waitFor();
  } finally {
    download.resolve();
    await browser.close();
    server.stop(true);
  }
}, 45000);
