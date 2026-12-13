import { expect, test } from "bun:test";
import * as HttpRouter from "effect/http/HttpRouter";
import { routes } from "../src/routes";

test("the deployment page links to the live API and icon", async () => {
  const server = HttpRouter.toWebHandler(routes, { disableLogger: true });
  const get = (path: string) => server.handler(new Request(new URL(path, "http://localhost").href));
  try {
    const page = await get("/");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    const html = await page.text();
    expect(html).toContain('href="/api/health"');
    expect(html).toContain('src="/namko.svg"');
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
