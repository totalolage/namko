import { expect, test } from "bun:test";
import * as BunHttpPlatform from "@effect/platform-bun/BunHttpPlatform";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Arr from "effect/Array";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { publicFile, routes } from "../src/routes";

test("the deployment exposes health and icon and restricts public file routes", async () => {
  const server = HttpRouter.toWebHandler(
    routes.pipe(Layer.provide(Layer.merge(BunHttpPlatform.layer, BunServices.layer))),
    { disableLogger: true },
  );
  const get = (path: string) => server.handler(new Request(new URL(path, "http://localhost").href));
  try {
    const paths = [
      "/app/private.json",
      "/app/%2fhidden.js",
      "/assets/file.map",
      "/app/not-found.js",
      "/api/mobile/releases/latest",
    ];
    for (const response of await Promise.all(Arr.map(paths, get))) {
      expect(response.status).toBe(404);
    }
    const icon = await get("/namko.svg");
    expect(icon.headers.get("content-type")).toContain("image/svg+xml");
    expect(await icon.text()).toContain("<svg");
    const health = await get("/api/health");
    expect(health.status).toBe(200);
    expect(health.headers.get("cache-control")).toBe("no-store");
    expect(await health.json()).toEqual({ service: "namko", status: "ok" });
    expect((await get("/missing")).status).toBe(404);
  } finally {
    await server.dispose();
  }
});

test("PWA screens and App Link fallbacks load the PWA shell, files keep their own routes", () => {
  for (const path of [
    "/app",
    "/app/",
    "/app/plan",
    "/app/restock/",
    "/app/cooking?tab=1",
    "/app/auth/android?state=s&code=c",
    "/app/recipe-edit",
  ])
    expect(publicFile(path)).toBe("app/index.html");
  expect(publicFile("/")).toBe("web/index.html");
  expect(publicFile("/app/sw.js")).toBe("app/sw.js");
  expect(publicFile("/app/manifest.webmanifest")).toBe("app/manifest.webmanifest");
  expect(publicFile("/app/assets/0123456789abcdef0123456789abcdef")).toBe(
    "app/assets/0123456789abcdef0123456789abcdef",
  );
  for (const path of [
    "/app/__namko/activated",
    "/app/_expo",
    "/app/assets",
    "/app/%2fhidden",
    "/app/../web",
    "/application",
    "/plan",
  ])
    expect(publicFile(path)).not.toBe("app/index.html");
});
