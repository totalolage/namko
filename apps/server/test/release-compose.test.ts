import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Str from "effect/String";
import { imagePlaceholder, renderCompose } from "../src/release/compose";

const root = new URL("../../../", import.meta.url);
const template = await Bun.file(new URL("deploy/household.yaml", root)).text();
const render = (version: string, text = template) =>
  renderCompose({ template: text, version }).pipe(Effect.exit, Effect.runSync);

test("pins every Namko service in the household Compose YAML to the release image", () => {
  const exit = render("0.1.7");
  expect(Exit.isSuccess(exit)).toBe(true);
  if (!Exit.isSuccess(exit)) return;
  const images = Arr.filter(
    Arr.map(Str.split("\n")(exit.value), Str.trim),
    Str.startsWith("image: ghcr.io/"),
  );
  expect(images.length).toBeGreaterThan(0);
  expect(Arr.dedupe(images)).toEqual(["image: ghcr.io/totalolage/namko:0.1.7"]);
  expect(Str.includes(imagePlaceholder)(exit.value)).toBe(false);
});

test("rejects malformed versions and templates without the placeholder", () => {
  expect(Exit.isFailure(render("latest"))).toBe(true);
  expect(Exit.isFailure(render("0.1.7", "services: {}\n"))).toBe(true);
});
