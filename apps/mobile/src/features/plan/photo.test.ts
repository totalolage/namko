import { expect, test } from "bun:test";
import { boundedPhoto, photoUri, selectedPhoto, withPhoto } from "./photo";

test("the photo queue accepts only supported, bounded images with decodable bytes", () => {
  expect(selectedPhoto({ base64: "AQI=" })).toEqual({
    type: "image/jpeg",
    bytes: new Uint8Array([1, 2]),
  });
  expect(selectedPhoto({ base64: "AQI=", mimeType: "image/svg+xml" })).toBeUndefined();
  expect(selectedPhoto({ base64: "AQI=", fileSize: 10485761 })).toBeUndefined();
  expect(selectedPhoto({ base64: "!" })).toBeUndefined();
  expect(selectedPhoto({})).toBeUndefined();
});
test("photo references stay separate from the bytes and keep the edit base", () => {
  const edit = { kind: "recipe", recipe: "r", base: "v", name: "Chléb" } as const;
  expect(withPhoto({ recipe: undefined, edits: [edit], id: "photo" })).toEqual([
    { ...edit, photo: "photo" },
  ]);
});
test("a recipe photo keeps the unit terms recorded before the recipe", () => {
  const unit = { kind: "unit", unit: "hrnek" } as const;
  const edit = { kind: "recipe", recipe: "r", base: "", name: "Polévka" } as const;
  expect(withPhoto({ recipe: undefined, edits: [unit, edit], id: "photo" })).toEqual([
    unit,
    { ...edit, photo: "photo" },
  ]);
  const saved = { recipe: "r", base: "b", name: "Polévka", photo: "", ingredients: [] };
  expect(withPhoto({ recipe: saved, edits: [unit], id: "photo" })).toEqual([
    unit,
    { kind: "recipe", recipe: "r", base: "b", photo: "photo" },
  ]);
  expect(withPhoto({ recipe: undefined, edits: [unit], id: "photo" })).toEqual([unit]);
});
test("generated and picked bytes share one bound and preview as data URIs", () => {
  const photo = { bytes: new Uint8Array([1, 2]), type: "image/jpeg" };
  expect(boundedPhoto(photo)).toBe(photo);
  expect(boundedPhoto({ ...photo, bytes: new Uint8Array() })).toBeUndefined();
  expect(boundedPhoto({ ...photo, bytes: new Uint8Array(10485761) })).toBeUndefined();
  expect(boundedPhoto({ ...photo, type: "image/gif" })).toBeUndefined();
  expect(photoUri(photo)).toBe("data:image/jpeg;base64,AQI=");
});
