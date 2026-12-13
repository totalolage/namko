import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { exchangePath, finishPath, startPath } from "../src/auth/android-protocol";

const pattern =
  /(?:HttpRouter\.add|route)\(\s*"(GET|POST|DELETE|PUT|PATCH|\*)"\s*,\s*"(\/api\/[^"]+)"/gu;
const policy = /^\| `([^\x60]+)` \| (local read|queued write|online only) \|$/u;
const source = (path: string) => Bun.file(new URL(path, import.meta.url)).text();

test("every mounted API operation has a documented delivery policy", async () => {
  const files = await Promise.all(
    Arr.map(["http/api", "auth/better-auth", "readiness", "release/routes", "routes"], (name) =>
      source(`../src/${name}.ts`),
    ),
  );
  const routes = Arr.flatMap(files, (code) =>
    Arr.map([...Str.matchAll(code, pattern)], (match) => `${match[1]} ${match[2]}`),
  );
  const expected = [
    ...routes,
    `GET /api/auth${startPath}`,
    `GET /api/auth${finishPath}`,
    `POST /api/auth${exchangePath}`,
  ];
  const docs = await source("../../../docs/api.md");
  const rows = Str.split(docs, "\n");
  const documented = Arr.getSomes(
    Arr.map(rows, (line) => Option.fromNullishOr(policy.exec(line)?.[1])),
  );
  expect(expected).toContain("POST /api/sync/push");
  expect(expected).toContain("GET /api/household");
  expect(Arr.sort(documented, Order.String)).toEqual(Arr.sort(expected, Order.String));
});
