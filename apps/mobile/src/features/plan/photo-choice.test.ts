import { afterEach, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import type { ImagePickerAsset } from "expo-image-picker";
import { setLocale } from "../../locale";
import {
  generationNotice,
  type PhotoProblem,
  photoBusy,
  photoMessage,
  photoSheetOpen,
  pickedPhoto,
  updateBusyRows,
} from "./photo-choice";
import { GenerationRequestFixture } from "./photo-controller-fixture";

afterEach(() => setLocale("cs"));

const asset = (base64: string, mimeType = "image/jpeg"): ImagePickerAsset => ({
  uri: "file:///photo.jpg",
  width: 1,
  height: 1,
  base64,
  mimeType,
});

test("a canceled camera or picker keeps the prior photo; only usable images replace it", () => {
  expect(pickedPhoto({ canceled: true, assets: null })).toEqual({ kind: "canceled" });
  expect(pickedPhoto({ canceled: false, assets: [asset("AQI=")] })).toEqual({
    kind: "photo",
    photo: { type: "image/jpeg", bytes: new Uint8Array([1, 2]) },
  });
  expect(pickedPhoto({ canceled: false, assets: [asset("AQI=", "image/gif")] })).toEqual({
    kind: "invalid",
  });
  expect(pickedPhoto({ canceled: false, assets: [] })).toEqual({ kind: "invalid" });
});

test("only the choices and the generation consent open the drawer", () => {
  expect(photoSheetOpen({ kind: "menu" })).toBe(true);
  expect(photoSheetOpen({ kind: "confirm", request: GenerationRequestFixture })).toBe(true);
  expect(photoSheetOpen({ kind: "closed" })).toBe(false);
  expect(photoSheetOpen({ kind: "picking" })).toBe(false);
  expect(photoSheetOpen({ kind: "generating" })).toBe(false);
});

test("only the camera, the picker and the generator make the choice busy", () => {
  expect(photoBusy({ kind: "picking" })).toBe(true);
  expect(photoBusy({ kind: "generating" })).toBe(true);
  expect(photoBusy({ kind: "closed" })).toBe(false);
  expect(photoBusy({ kind: "menu" })).toBe(false);
  expect(
    photoBusy({ kind: "confirm", request: { membership: "m", name: "n", ingredients: [] } }),
  ).toBe(false);
});

const problems: readonly PhotoProblem[] = [
  "invalid",
  "cameraDenied",
  "cameraFailed",
  "name",
  "itemName",
  "nameLength",
  "offline",
  "unconfigured",
  "quota",
  "busy",
  "failed",
];

test("every photo problem has distinct Czech and Ukrainian wording", () => {
  const czech = Arr.map(problems, photoMessage);
  setLocale("uk");
  const ukrainian = Arr.map(problems, photoMessage);
  expect(new Set(czech).size).toBe(problems.length);
  expect(new Set(ukrainian).size).toBe(problems.length);
  for (const [index, message] of czech.entries()) expect(ukrainian[index]).not.toBe(message);
});

/** OpenAI is named as the first recipient and Google Gemini after it as the fallback. */
const openAiThenGemini = /OpenAI.*Google Gemini/s;

test("the confirmation names OpenAI, then Google Gemini, and lists exactly what is sent", () => {
  const request = { membership: "m1", name: "Chléb", ingredients: ["mouka", "voda"] };
  const czech = generationNotice(request);
  expect(czech.body).toMatch(openAiThenGemini);
  expect(czech.body).toContain("nejdřív společnosti OpenAI");
  expect(czech.body).toContain("stejné názvy službě Google Gemini");
  expect(czech.sent).toBe("Chléb · mouka, voda");
  expect(generationNotice({ ...request, ingredients: [] }).sent).toBe("Chléb");
  setLocale("uk");
  expect(generationNotice(request).body).toMatch(openAiThenGemini);
  expect(generationNotice(request).body).toContain("ті самі назви");
  expect(generationNotice(request).body).not.toBe(czech.body);
});

test("an ingredient confirmation sends only the item name", () => {
  const item = { membership: "m1", name: "mouka", ingredients: [], subject: "ingredient" } as const;
  const czech = generationNotice(item);
  expect(czech.body).toMatch(openAiThenGemini);
  expect(czech.body).toContain("suroviny");
  expect(czech.body).toContain("stejný název službě Google Gemini");
  expect(czech.sent).toBe("mouka");
  setLocale("uk");
  expect(generationNotice(item).body).toMatch(openAiThenGemini);
  expect(generationNotice(item).body).toContain("ту саму назву");
  expect(generationNotice(item).body).not.toBe(czech.body);
});

test("finishing one of two photo choices keeps saving blocked until the other finishes", () => {
  const first = updateBusyRows(1)(true)(new Set());
  expect(updateBusyRows(1)(true)(first)).toBe(first);
  const both = updateBusyRows(2)(true)(first);
  const remaining = updateBusyRows(2)(false)(both);
  expect([...remaining]).toEqual([1]);
  expect(updateBusyRows(1)(false)(remaining).size).toBe(0);
});
