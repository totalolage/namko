import { afterEach, expect, test } from "bun:test";
import { setLocale } from "../../locale";
import {
  itemPhotoLabels,
  photoActions,
  photoProgress,
  recipePhotoLabels,
  tileLabel,
} from "./photo-labels";

afterEach(() => setLocale("cs"));

test("a tile offers to add a photo until it has one, then to change it", () => {
  expect(tileLabel({ labels: recipePhotoLabels(), hasPhoto: false })).toBe("Přidat fotku receptu");
  expect(tileLabel({ labels: recipePhotoLabels(), hasPhoto: true })).toBe("Změnit fotku receptu");
  expect(tileLabel({ labels: itemPhotoLabels(" Mouka "), hasPhoto: true })).toBe(
    "Změnit fotku: Mouka",
  );
});

test("the photo announces progress until the choice settles", () => {
  expect(photoProgress({ kind: "generating" })?.label).toBe("Vytvářím obrázek…");
  expect(photoProgress({ kind: "picking" })?.label).toBe("Nahrávám obrázek…");
  expect(photoProgress({ kind: "saving" })?.label).toBe("Ukládám fotku…");
  expect(photoProgress({ kind: "closed" })).toBeUndefined();
  const preview = { bytes: new Uint8Array([255, 216, 255]), type: "image/jpeg" };
  expect(photoProgress({ kind: "generating", preview })?.preview).toBe(preview);
});

test("shared photo actions pair camera, gallery and sparkles icons with localized labels", () => {
  expect(photoActions()).toEqual([
    { key: "take", icon: "camera", label: "Vyfotit" },
    { key: "upload", icon: "gallery", label: "Nahrát obrázek" },
    { key: "askGenerate", icon: "sparkles", label: "Vygenerovat obrázek" },
  ]);
  setLocale("uk");
  expect(photoActions()).toEqual([
    { key: "take", icon: "camera", label: "Сфотографувати" },
    { key: "upload", icon: "gallery", label: "Завантажити зображення" },
    { key: "askGenerate", icon: "sparkles", label: "Створити зображення" },
  ]);
});
