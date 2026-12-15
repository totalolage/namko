import { expect, test } from "bun:test";
import * as ConfigProvider from "effect/ConfigProvider";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { expo } from "../../mobile/app.json";
import { assetLinks } from "../src/asset-links";

const origin = "https://namko.f8y.dev";

test("the manifest and Android app links use the same origin and leave OAuth in the browser", () => {
  expect(expo.extra.apiOrigin).toBe(origin);
  expect(expo.updates.url).toBe(`${origin}/api/mobile/updates/manifest`);
  expect(expo.experiments.baseUrl).toBe("/app");
  expect(expo.android.intentFilters).toEqual([
    {
      action: "VIEW",
      autoVerify: true,
      category: ["BROWSABLE", "DEFAULT"],
      data: [
        { scheme: "https", host: "namko.f8y.dev", pathPrefix: "/app/" },
        { scheme: "https", host: "namko.f8y.dev", path: "/app" },
      ],
    },
  ]);
});

test("Android association needs a configured signing certificate", async () => {
  const readLinks = async (config: Record<string, string>) => {
    const app = assetLinks.pipe(
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
    );
    const server = HttpRouter.toWebHandler(app, { disableLogger: true });
    try {
      const response = await server.handler(new Request(`${origin}/.well-known/assetlinks.json`));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("application/json");
      return await response.json();
    } finally {
      await server.dispose();
    }
  };
  expect(await readLinks({})).toEqual([]);
  expect(await readLinks({ ANDROID_SIGNING_SHA256: "invalid" })).toEqual([]);
  const second = `${Str.repeat("01:", 31)}EF`;
  expect(
    await readLinks({ ANDROID_SIGNING_SHA256: `${Str.repeat("AB:", 31)}CD, invalid` }),
  ).toEqual([]);
  expect(
    await readLinks({ ANDROID_SIGNING_SHA256: ` ${Str.repeat("ab:", 31)}cd ,${second}` }),
  ).toMatchObject([
    { target: { sha256_cert_fingerprints: [`${Str.repeat("AB:", 31)}CD`, second] } },
  ]);
  const fingerprint = `${Str.repeat("AB:", 31)}CD`;
  expect(await readLinks({ ANDROID_SIGNING_SHA256: fingerprint })).toEqual([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "net.kalny.namko",
        sha256_cert_fingerprints: [fingerprint],
      },
    },
  ]);
});
