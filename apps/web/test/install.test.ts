import { afterAll, describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { Window } from "happy-dom";
import { type Availability, judge } from "../src/install/release";
import "./etsx";

// .etsx modules load only after the test transform is registered.
const { components, CheckRelease, InstallMessage } = await import("../src/install/Install.etsx");
const { installServices, wantsInstall } = await import("../src/entry");

const origin = "https://namko.example";
const sha256 = Str.repeat(64)("a");
const release = (
  overrides: {
    readonly apkUrl?: string;
    readonly apkSha256?: string;
    readonly sizeBytes?: number;
  } = {},
) => ({
  version: "1.4.0",
  versionCode: 14,
  apkUrl: `${origin}/api/mobile/releases/1.4.0/apk`,
  apkSha256: sha256,
  sizeBytes: 23_456_789,
  minSupportedVersionCode: 1,
  minSupportedJsApiVersion: 1,
  ...overrides,
});
const available: Availability = {
  _tag: "Available",
  offer: {
    version: "1.4.0",
    path: "/api/mobile/releases/1.4.0/apk",
    sha256,
    sizeBytes: 23_456_789,
  },
};

describe("latest release judgement", () => {
  test("offers the release's own download route on this origin", () => {
    expect(judge({ origin, status: 200, body: release() })).toEqual(available);
  });

  test("a missing release, a failed lookup and a malformed body are unavailable", () => {
    expect(judge({ origin, status: 404, body: null })).toEqual({
      _tag: "Unavailable",
      reason: "none",
    });
    expect(judge({ origin, status: 503, body: release() })).toEqual({
      _tag: "Unavailable",
      reason: "unreachable",
    });
    for (const body of [undefined, {}, release({ apkSha256: "abc" }), release({ sizeBytes: 0 })]) {
      expect(judge({ origin, status: 200, body })).toEqual({
        _tag: "Unavailable",
        reason: "invalid",
      });
    }
  });

  test("refuses an APK elsewhere, over plain HTTP or with extra URL parts", () => {
    const refused = [
      "https://mirror.example/api/mobile/releases/1.4.0/apk",
      "http://namko.example/api/mobile/releases/1.4.0/apk",
      `${origin}/api/mobile/releases/1.3.0/apk`,
      `${origin}/api/mobile/releases/1.4.0/apk?redirect=1`,
      `${origin}/api/mobile/releases/1.4.0/apk#x`,
      "https://user:pass@namko.example/api/mobile/releases/1.4.0/apk",
      "/api/mobile/releases/1.4.0/apk",
    ];
    for (const apkUrl of refused) {
      expect(judge({ origin, status: 200, body: release({ apkUrl }) })).toEqual({
        _tag: "Unavailable",
        reason: "invalid",
      });
    }
    const plain = "http://namko.example";
    expect(
      judge({
        origin: plain,
        status: 200,
        body: release({ apkUrl: `${plain}/api/mobile/releases/1.4.0/apk` }),
      }),
    ).toMatchObject({ _tag: "Unavailable" });
  });

  test("allows plain HTTP only on a loopback deployment", () => {
    const local = "http://127.0.0.1:8080";
    expect(
      judge({
        origin: local,
        status: 200,
        body: release({ apkUrl: `${local}/api/mobile/releases/1.4.0/apk` }),
      }),
    ).toEqual(available);
  });

  test("only ?install=android opens the install page", () => {
    expect(wantsInstall("?install=android")).toBe(true);
    expect(wantsInstall("?install=ios")).toBe(false);
    expect(wantsInstall("")).toBe(false);
  });
});

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);

describe("install page (A5, A8)", () => {
  test("an unavailable release keeps the web usable and retries into a download", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(components.Install, {});
          s.expect(HtmlLocator.role("heading", { name: "Ňamko pro Android" })).toExist();
          s.expect(Locator.text("Zjišťuji nejnovější verzi…")).toExist();
          s.expectHas(CheckRelease);
          s.resolve(
            CheckRelease,
            InstallMessage.CheckedRelease({
              availability: { _tag: "Unavailable", reason: "none" },
            }),
          );
          s.expect(
            Locator.text("Aplikace pro Android zatím na tomto serveru není vydaná."),
          ).toExist();
          s.expect(HtmlLocator.role("link", { name: "Pokračovat na webu" })).toExist();
          s.expect(HtmlLocator.role("link", { name: "Stáhnout APK" })).toBeAbsent();
          s.click(HtmlLocator.role("button", { name: "Zkusit znovu" }));
          s.expect(HtmlLocator.role("button", { name: "Zjišťuji…" })).toBeDisabled();
          s.expectHas(CheckRelease);
          s.resolve(CheckRelease, InstallMessage.CheckedRelease({ availability: available }));
          s.expect(HtmlLocator.role("link", { name: "Stáhnout APK" })).toExist();
          s.expect(Locator.text("1.4.0")).toExist();
          s.expect(Locator.text(sha256)).toExist();
          s.expect(Locator.text("23,5 MB")).toExist();
          s.expect(
            HtmlLocator.role("heading", { name: "Když instalace nebo aktualizace selže" }),
          ).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("an unreachable server and a refused offer explain themselves", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(components.Install, {});
          s.resolve(
            CheckRelease,
            InstallMessage.CheckedRelease({
              availability: { _tag: "Unavailable", reason: "unreachable" },
            }),
          );
          s.expect(Locator.text("Zkontrolujte připojení")).toExist();
          s.click(HtmlLocator.role("button", { name: "Zkusit znovu" }));
          s.resolve(
            CheckRelease,
            InstallMessage.CheckedRelease({
              availability: { _tag: "Unavailable", reason: "invalid" },
            }),
          );
          s.expect(Locator.text("neplatný odkaz")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());
});

// The real DOM host and lookup against a synthetic release server.
const window = new Window({ url: "http://127.0.0.1/" });
const globals = [
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "Event",
  "MouseEvent",
  "MutationObserver",
];
for (const name of globals) {
  Object.defineProperty(globalThis, name, { value: Reflect.get(window, name), configurable: true });
}
let published = true;
const server: Bun.Server<undefined> = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request): Response => {
    if (new URL(request.url).pathname !== "/api/mobile/releases/latest")
      return new Response(null, { status: 404 });
    if (!published) return new Response(null, { status: 404 });
    return Response.json(release({ apkUrl: `${server.url.origin}/api/mobile/releases/1.4.0/apk` }));
  },
});
afterAll(async () => {
  for (const name of globals) Reflect.deleteProperty(globalThis, name);
  await server.stop(true);
  await window.happyDOM.close();
});

const mounted = (check: (body: HTMLElement) => void) =>
  BrowserHost.mount(
    components.Install.pipe(Component.provide(installServices(server.url.origin))),
    {},
    document.body,
  ).pipe(
    Layer.build,
    Effect.andThen(Effect.sleep("100 millis")),
    Effect.andThen(Effect.sync(() => check(document.body))),
    Effect.scoped,
    Effect.runPromise,
  );

test("the browser page fetches the latest release and links its APK on this origin", async () => {
  published = true;
  await mounted((body) => {
    const link = body.querySelector("a[download]");
    expect(link?.getAttribute("href")).toBe("/api/mobile/releases/1.4.0/apk");
    expect(link?.getAttribute("download")).toBe("namko-1.4.0.apk");
    expect(body.textContent).toContain(sha256);
  });
});

test("the browser page reports an unpublished release with a retry", async () => {
  published = false;
  await mounted((body) => {
    expect(body.querySelector("a[download]")).toBeNull();
    expect(body.textContent).toContain("není vydaná");
    expect(body.querySelector("button")?.textContent).toBe("Zkusit znovu");
  });
});
