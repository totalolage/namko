import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { expo } from "../../../app.json";
import { appPath, basePath, stripBase } from "./app-path";

const origin = expo.extra.apiOrigin;
const scheme = expo.scheme;
const open = (url: string) => appPath({ url, origin, scheme });
const routeFiles = new Set(new Bun.Glob("**/*.tsx").scanSync(`${import.meta.dir}/../../../app`));

/** Whether Expo Router has a route file for a static path, inside a group or not. */
const hasRoute = (path: string) => {
  const name = path === "/" ? "index" : Str.slice(path, 1);
  return Arr.some([`${name}.tsx`, `(main)/${name}.tsx`], (file) => routeFiles.has(file));
};

describe("App Links and namko: links open the PWA's screen", () => {
  test("the base matches the PWA build and the verified filter", () => {
    expect(basePath).toBe(expo.experiments.baseUrl);
    expect(expo.android.intentFilters[0]?.data).toContainEqual({
      scheme: "https",
      host: new URL(origin).host,
      pathPrefix: `${basePath}/`,
    });
  });

  const sections = [
    "/",
    "/plan",
    "/restock",
    "/list",
    "/household",
    "/merge",
    "/kitchen",
    "/auth/android",
  ];
  test.each(sections)("%s resolves to an existing route from every link form", (section) => {
    expect(hasRoute(section)).toBe(true);
    const tail = section === "/" ? "" : section;
    for (const url of [
      `${origin}${basePath}${tail}`,
      `${origin}${basePath}${tail}/`,
      `${scheme}://${Str.slice(tail, 1)}`,
      `${scheme}://app${tail}`,
      `${scheme}:///${Str.slice(tail, 1)}`,
      `${basePath}${tail}`,
    ])
      expect(open(url)).toBe(section);
  });

  test("query and fragment survive, so the sign-in return and item links keep their data", () => {
    expect(open(`${origin}/app/auth/android?state=s&code=c`)).toBe("/auth/android?state=s&code=c");
    expect(open(`${scheme}://recipe?id=r1#top`)).toBe("/recipe?id=r1#top");
    expect(open("/app/item?id=i1")).toBe("/item?id=i1");
    expect(open(`${Str.toUpperCase(origin)}/app/plan`)).toBe("/plan");
  });

  test("other links pass through unchanged", () => {
    for (const url of [
      "https://example.com/app/plan",
      "http://namko.f8y.dev/app/plan",
      `${scheme}://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8081`,
      "exp://127.0.0.1:8081/--/plan",
      "not a url",
    ])
      expect(open(url)).toBe(url);
    expect(appPath({ url: `${origin}/app/plan`, origin: undefined, scheme })).toBe(
      `${origin}/app/plan`,
    );
  });

  test("only the base itself is stripped", () => {
    expect(stripBase("/apple")).toBe("/apple");
    expect(stripBase("//app//plan//")).toBe("/plan");
    expect(stripBase("")).toBe("/");
  });
});
