import { expect, test } from "bun:test";
import { itemPhotoLabels, recipePhotoLabels, tileLabel } from "./photo-labels";

test("a tile offers to add a photo until it has one, then to change it", () => {
  expect(tileLabel({ labels: recipePhotoLabels(), hasPhoto: false })).toBe("Přidat fotku receptu");
  expect(tileLabel({ labels: recipePhotoLabels(), hasPhoto: true })).toBe("Změnit fotku receptu");
  expect(tileLabel({ labels: itemPhotoLabels(" Mouka "), hasPhoto: true })).toBe(
    "Změnit fotku: Mouka",
  );
});
