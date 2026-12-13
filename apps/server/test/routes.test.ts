import { expect, test } from "bun:test";
import * as BunHttpPlatform from "@effect/platform-bun/BunHttpPlatform";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Arr from "effect/Array";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { routes } from "../src/routes";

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
