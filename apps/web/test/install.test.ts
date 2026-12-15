import { afterAll, describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { Window } from "happy-dom";
import { obtainium } from "../src/install/obtainium";
import { type Availability, judge } from "../src/install/release";
import "./etsx";

// .etsx modules load only after the test transform is registered.
const { components, CheckRelease, InstallMessage } = await import("../src/install/Install.etsx");
const { ChooseLanguage } = await import("../src/ui/language");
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
    feed: `${origin}/api/mobile/releases/latest`,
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
      "obtainium://add/https://namko.example/api/mobile/releases/1.4.0/apk",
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
    ).toEqual({
      _tag: "Available",
      offer: { ...available.offer, feed: `${local}/api/mobile/releases/latest` },
    });
  });

  test("only ?install=android opens the install page", () => {
    expect(wantsInstall("?install=android")).toBe(true);
    expect(wantsInstall("?install=ios")).toBe(false);
    expect(wantsInstall("")).toBe(false);
  });
});

// An independent model of Obtainium's HTML source on a JSON page (lib/app_sources/html.dart):
// collect the JSON strings, extract URLs, keep those matching the link filter, take the
// alphanumerically last and read the version from it.
const ImportedApp = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    url: Schema.String,
    author: Schema.String,
    name: Schema.String,
    additionalSettings: Schema.fromJsonString(
      Schema.Struct({
        customLinkFilterRegex: Schema.String,
        versionExtractionRegEx: Schema.String,
        matchGroupToUse: Schema.FiniteFromString,
      }),
    ),
  }),
);
const deepLinkPrefix = "obtainium://app/";
const setupFor = (feed: string) => Option.getOrThrow(obtainium(feed));
const imported = (link: string) => {
  const json = decodeURIComponent(Str.slice(deepLinkPrefix.length)(link));
  return Option.getOrThrow(Schema.decodeOption(ImportedApp)(json));
};
const urlPattern = /(?:https?|ftp):\/\/[^\s"'<>[\]{}]+/g;
const obtainiumReads = (
  body: Readonly<Record<string, string | number>>,
  settings: (typeof ImportedApp.Type)["additionalSettings"],
) => {
  const urls = Arr.flatMap(Rec.values(body), (value) =>
    Arr.map(Arr.fromIterable(Str.matchAll(urlPattern)(`${value}`)), (match) => match[0]),
  );
  const filter = new RegExp(settings.customLinkFilterRegex);
  const link = Arr.last(
    Arr.sort(
      Arr.filter(urls, (url) => filter.test(url)),
      Order.String,
    ),
  );
  const version = Option.flatMap(link, (url) =>
    Option.flatMap(Str.match(new RegExp(settings.versionExtractionRegEx))(url), (groups) =>
      Arr.get(groups, settings.matchGroupToUse),
    ),
  );
  return { link: Option.getOrUndefined(link), version: Option.getOrUndefined(version) };
};

describe("Obtainium setup", () => {
  const feed = `${origin}/api/mobile/releases/latest`;
  const apkUrl = `${origin}/api/mobile/releases/1.4.0/apk`;

  test("the deep link imports the app with settings encoded as a JSON string", () => {
    const { link, linkFilter } = setupFor(feed);
    expect(Str.startsWith(deepLinkPrefix)(link)).toBe(true);
    expect(linkFilter).toBe("^https://namko\\.example/api/mobile/releases/[^/]+/apk$");
    expect(imported(link)).toEqual({
      id: "net.kalny.namko",
      url: feed,
      author: "namko.example",
      name: "Ňamko",
      additionalSettings: {
        customLinkFilterRegex: linkFilter,
        versionExtractionRegEx: "/api/mobile/releases/([^/]+)/apk$",
        matchGroupToUse: 1,
      },
    });
  });

  test("the feed yields only this origin's APK and its version", () => {
    const settings = imported(setupFor(feed).link).additionalSettings;
    const foreign = [
      "https://mirror.example/api/mobile/releases/9.9.9/apk",
      "https://namko.example.evil/api/mobile/releases/9.9.9/apk",
      "https://namkoXexample/api/mobile/releases/9.9.9/apk",
      `${origin}/api/mobile/releases/9.9.9/apk/x`,
    ];
    for (const obtainiumUrl of foreign) {
      expect(obtainiumReads({ ...release(), obtainiumUrl }, settings)).toEqual({
        link: apkUrl,
        version: "1.4.0",
      });
      expect(obtainiumReads({ ...release({ apkUrl: feed }), obtainiumUrl }, settings)).toEqual({
        link: undefined,
        version: undefined,
      });
    }
  });

  test("the filter escapes a loopback origin with a port", () => {
    const local = "http://127.0.0.1:8080";
    const { linkFilter } = setupFor(`${local}/api/mobile/releases/latest`);
    const filter = new RegExp(linkFilter);
    expect(filter.test(`${local}/api/mobile/releases/1.4.0/apk`)).toBe(true);
    expect(filter.test("http://127a0a0a1:8080/api/mobile/releases/1.4.0/apk")).toBe(false);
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
          s.expect(HtmlLocator.role("link", { name: "Přidat do Obtainium" })).toBeAbsent();
          s.click(HtmlLocator.role("button", { name: "Zkusit znovu" }));
          s.expect(HtmlLocator.role("button", { name: "Zjišťuji…" })).toBeDisabled();
          s.expectHas(CheckRelease);
          s.resolve(CheckRelease, InstallMessage.CheckedRelease({ availability: available }));
          s.expect(HtmlLocator.role("link", { name: "Stáhnout APK" })).toExist();
          s.expect(HtmlLocator.role("link", { name: "Přidat do Obtainium" })).toExist();
          s.expect(HtmlLocator.role("heading", { name: "Ruční nastavení" })).toExist();
          s.expect(Locator.text(`${origin}/api/mobile/releases/latest`)).toExist();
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

  test("offers both languages, each named in itself, and switches to Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(components.Install, {});
          s.resolve(CheckRelease, InstallMessage.CheckedRelease({ availability: available }));
          const language = (name: string) =>
            Locator.inside(
              HtmlLocator.role("group", { name: "Jazyk" }),
              HtmlLocator.role("button", { name }),
            );
          s.expect(language("Čeština")).toHaveAttribute("aria-pressed", "true");
          s.expect(language("Čeština")).toHaveAttribute("lang", "cs");
          s.expect(language("Українська")).toHaveAttribute("aria-pressed", "false");
          s.expect(language("Українська")).toHaveAttribute("lang", "uk");
          s.click(language("Українська"));
          s.expectHas(ChooseLanguage);
          expect(s.pending.at(-1)?.command.args).toEqual({ language: "uk" });
          s.resolve(ChooseLanguage, undefined);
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
    const feed = `${server.url.origin}/api/mobile/releases/latest`;
    const tracker = body.querySelector('a[href^="obtainium:"]');
    expect(tracker?.getAttribute("href")).toBe(setupFor(feed).link);
    expect(tracker?.textContent).toContain("Přidat do Obtainium");
    expect(body.textContent).toContain(feed);
    expect(body.textContent).toContain(setupFor(feed).linkFilter);
    expect(body.querySelector('a[href="/app"]')?.textContent).toContain("Pokračovat na webu");
  });
});

test("the browser page reports an unpublished release with a retry", async () => {
  published = false;
  await mounted((body) => {
    expect(body.querySelector("a[download]")).toBeNull();
    expect(body.querySelector('a[href^="obtainium:"]')).toBeNull();
    expect(body.textContent).toContain("není vydaná");
    expect(body.querySelector("button:not([lang])")?.textContent).toBe("Zkusit znovu");
  });
});
