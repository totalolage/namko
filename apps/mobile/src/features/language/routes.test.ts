import { expect, test } from "bun:test";
import { Glob } from "bun";
import * as Arr from "effect/Array";

const wrapped = /export default localized\(\w+\);/u;
const app = `${import.meta.dir}/../../../app`;
// Layouts re-render with the root; these routes render no copy of their own.
const exempt = new Set([
  "_layout.tsx",
  "(main)/_layout.tsx",
  "+native-intent.tsx",
  "auth/android.tsx",
]);

test("every screen route re-renders on a language change", async () => {
  const routes = Arr.filter(
    Array.from(new Glob("**/*.tsx").scanSync(app)),
    (path) => !exempt.has(path),
  );
  expect(routes.length).toBeGreaterThan(0);
  const sources = await Promise.all(
    Arr.map(routes, async (path) => ({ path, source: await Bun.file(`${app}/${path}`).text() })),
  );
  const unwrapped = Arr.filter(sources, ({ source }) => !wrapped.test(source));
  expect(Arr.map(unwrapped, ({ path }) => path)).toEqual([]);
});
