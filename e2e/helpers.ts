import { expect, type Locator, type Page, type Request, type Response } from "@playwright/test";
import * as Schema from "effect/Schema";

interface DialogEntranceProbe {
  animated: boolean;
  props: string;
}

interface IngredientsSlideProbe {
  minY: number;
  clipped: boolean;
}

export interface RectJson {
  x: number;
  y: number;
  width: number;
  height: number;
}

declare global {
  var namkoPulses: Array<number | number[]> | undefined;
  var namkoDialogEntrance: DialogEntranceProbe | undefined;
  var namkoIngredientsSlide: IngredientsSlideProbe | undefined;
  var namkoTitleLines: ((node: Element) => Array<[number, number]>) | undefined;
  var namkoFramesOfTitle: Array<Array<[number, number]>> | undefined;
  var namkoFirstBowl: RectJson | undefined;
}

// Valid 1x1 JPEG for photo upload and mocked image generation responses.
export const tinyJpegBase64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

export const tinyJpegBytes: Uint8Array = Uint8Array.from(Buffer.from(tinyJpegBase64, "base64"));

export const pieceOption = /^kus( |$)/;
export const gramOption = /^gram( |$)/;
export const potatoNeed = /Brambory.*2 ks/;
export const potatoSlider = /Brambory/;
export const seasoningNeed = /Majoránka.*Podle chuti/;
export const finishButton = /^Dokončit/;
export const householdUnits = /^Jednotky/;
const pendingCount = /^Synchronizace, čeká/;

const IngredientGenerateRequest = Schema.Struct({
  membership: Schema.String,
  subject: Schema.Literal("ingredient"),
  name: Schema.String,
  ingredients: Schema.Array(Schema.String),
  fallback: Schema.Literal("gemini"),
});
const decodeIngredientGenerate = Schema.decodeUnknownSync(IngredientGenerateRequest);

export function expectIngredientGenerateRequest(request: Request, expectedName: string): void {
  const parsed = decodeIngredientGenerate(request.postDataJSON(), { onExcessProperty: "error" });
  expect(parsed.name).toBe(expectedName);
  expect(parsed.ingredients).toEqual([]);
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflows, "Horizontal overflow detected").toBe(false);
}

// Sync is transparent: no pending counts, offline banners or manual sync controls.
export async function expectQuietSync(page: Page): Promise<void> {
  for (const text of ["Synchronizovat", "Čeká na odeslání", "Bez připojení", "Offline"]) {
    await expect(page.getByText(text), `Unexpected routine sync UI: ${text}`).toHaveCount(0);
  }
  await expect(page.getByLabel(pendingCount), "Unexpected routine sync pending count").toHaveCount(
    0,
  );
}

export function waitForSyncPush(page: Page, kind: string, text = ""): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/sync/push") &&
      response.ok() &&
      response.request().postData()?.includes(`"kind":"${kind}"`) === true &&
      response.request().postData()?.includes(text) === true,
  );
}

export async function captureHaptics(page: Page): Promise<void> {
  await page.evaluate(() => {
    globalThis.namkoPulses = [];
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: (pulse: number | number[]) => {
        globalThis.namkoPulses?.push(pulse);
        return true;
      },
    });
  });
}

export function readHaptics(page: Page): Promise<Array<number | number[]>> {
  return page.evaluate(() => globalThis.namkoPulses ?? []);
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function requireBox(locator: Locator, description: string): Promise<RectJson> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`Missing bounding box for ${description}`);
  }
  return box;
}

/** Verifies that an input label straddles its control's top border instead of floating above it. */
export async function expectBorderLabel(
  scope: Page | Locator,
  labelText: string,
  control: Locator,
): Promise<void> {
  const label = scope.getByText(labelText, { exact: true }).first();
  await expect(label).toBeVisible();
  await expect(control).toBeVisible();
  const controlHandle = await control.elementHandle();
  if (controlHandle === null) {
    throw new Error(`Missing element for control "${labelText}"`);
  }
  const metrics = await label
    .evaluate((labelNode, controlNode) => {
      const labelBox = labelNode.getBoundingClientRect();
      const controlBox = controlNode.getBoundingClientRect();
      return {
        labelBox: {
          x: labelBox.x,
          y: labelBox.y,
          width: labelBox.width,
          height: labelBox.height,
        },
        controlBox: {
          x: controlBox.x,
          y: controlBox.y,
          width: controlBox.width,
          height: controlBox.height,
        },
        clipped: labelNode.scrollWidth > labelNode.clientWidth + 1,
      };
    }, controlHandle)
    .finally(() => controlHandle.dispose());
  const { labelBox, controlBox, clipped } = metrics;
  expect(labelBox.y, `Label "${labelText}" must start above the control top edge`).toBeLessThan(
    controlBox.y,
  );
  expect(
    labelBox.y + labelBox.height,
    `Label "${labelText}" must cross the control top border`,
  ).toBeGreaterThan(controlBox.y);
  expect(
    labelBox.x,
    `Label "${labelText}" must sit inside the control left edge`,
  ).toBeGreaterThanOrEqual(controlBox.x - 2);
  expect(
    labelBox.x + labelBox.width,
    `Label "${labelText}" must fit inside the control right edge`,
  ).toBeLessThanOrEqual(controlBox.x + controlBox.width + 2);
  expect(clipped, `Label "${labelText}" must not be truncated`).toBe(false);
}

export async function dragRow(
  page: Page,
  box: { readonly x: number; readonly y: number; readonly height: number },
  target: { readonly y: number },
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const x = box.x + 8;
  const y = box.y + box.height / 2;
  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await sleep(330);
    for (let step = 1; step <= 9; step += 1) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: y + ((target.y - y) * step) / 9 }],
      });
    }
  } finally {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  }
}

export async function revealSwipeActions(
  page: Page,
  row: Locator,
  name: string,
  rowLabel = `Koupeno ${name}`,
  startFrom?: Locator,
): Promise<void> {
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  expect(box, `Missing row for ${name}`).not.toBeNull();
  if (box === null) return;
  const origin =
    startFrom === undefined ? null : await requireBox(startFrom, `swipe start for ${name}`);
  const pencil = page.getByLabel(`Upravit ${name}`, { exact: true }).first();
  const underneath = await pencil.boundingBox();
  const item = page.getByLabel(rowLabel, { exact: true }).first();
  const closed = await item.boundingBox();
  const session = await page.context().newCDPSession(page);
  const y = origin === null ? box.y + box.height / 2 : origin.y + origin.height / 2;
  const points =
    origin === null
      ? [220, 195, 160, 120, 80]
      : [0, -25, -60, -100, -140].map((delta) => origin.x + origin.width - 4 + delta);
  try {
    for (const [index, x] of points.entries()) {
      await session.send("Input.dispatchTouchEvent", {
        type: index === 0 ? "touchStart" : "touchMove",
        touchPoints: [{ x, y }],
      });
    }
  } finally {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  }
  for (const verb of ["Upravit", "Odebrat"]) {
    await page.waitForFunction((label) => {
      const button = document.querySelector(`[aria-label="${label}"]`);
      if (button === null) return false;
      const rect = button.getBoundingClientRect();
      return (
        rect.width >= 44 &&
        rect.height >= 44 &&
        button.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        )
      );
    }, `${verb} ${name}`);
    const action = page.getByLabel(`${verb} ${name}`, { exact: true }).first();
    await expect(action.locator("svg")).toBeVisible();
    expect((await action.textContent())?.trim() ?? "").toBe("");
  }
  const opened = await row.boundingBox();
  const edit = await pencil.boundingBox();
  const card = await item.boundingBox();
  expect(card, "Missing opened card box").not.toBeNull();
  expect(edit, "Missing edit action box").not.toBeNull();
  expect(underneath, "Missing initial edit action box").not.toBeNull();
  expect(opened, "Missing opened row box").not.toBeNull();
  expect(closed, "Missing closed card box").not.toBeNull();
  if (card === null || edit === null || underneath === null || opened === null || closed === null) {
    return;
  }
  expect(edit.x, "Action button must stay stationary").toBe(underneath.x);
  expect(card.x + card.width, "Card must slide clear of stationary actions").toBeLessThanOrEqual(
    edit.x,
  );
  expect(card.x, "Card must slide left").toBeLessThan(closed.x);
  expect(opened.x - box.x, "Contents must travel the same distance as card").toBe(
    card.x - closed.x,
  );
}

export async function uploadPhotoByHolding(page: Page, trigger: Locator): Promise<void> {
  await trigger.click({ delay: 750 });
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "Vyfotit" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Vygenerovat obrázek" })).toBeVisible();
  const chooserPromise = page.waitForEvent("filechooser");
  await sheet.getByRole("button", { name: "Nahrát obrázek" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(tinyJpegBytes),
  });
}

export async function expectBowlPlaceholder(surface: Locator): Promise<void> {
  const box = await surface.boundingBox();
  const bowl = await surface.locator("svg").boundingBox();
  expect(box, "Missing dish surface").not.toBeNull();
  expect(bowl, "Missing bowl icon").not.toBeNull();
  if (box === null || bowl === null) return;
  expect(Math.abs(bowl.x + bowl.width / 2 - box.x - box.width / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(bowl.y + bowl.height / 2 - box.y - box.height / 2)).toBeLessThanOrEqual(1);
  expect((await surface.textContent())?.trim() ?? "").toBe("");
}

export async function expectRecipeHero(page: Page, mediaSelector: string): Promise<void> {
  const hero = page.getByTestId("recipe-hero");
  await expect(hero.locator(mediaSelector)).toBeVisible();
  const header = await page
    .getByRole("button", { name: "Upravit", exact: true })
    .locator("../..")
    .boundingBox();
  const box = await hero.boundingBox();
  expect(header, "Missing recipe header").not.toBeNull();
  expect(box, "Missing recipe hero").not.toBeNull();
  if (header === null || box === null) return;
  expect(Math.abs(box.width - header.width)).toBeLessThanOrEqual(1);
  expect(box.height).toBeGreaterThanOrEqual(120);
  expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
  await expect(page.getByText("Suroviny pro 1×")).toBeHidden();
}

export async function expectDialogEntrance(
  page: Page,
  label: string,
  property: "translate" | "scale",
  open: () => Promise<void>,
): Promise<void> {
  await page.evaluate(
    ({ target, prop }) => {
      globalThis.namkoDialogEntrance = { animated: false, props: "" };
      const sample = () => {
        const dialog = document.querySelector(`dialog[open][aria-label="${target}"]`);
        if (dialog !== null) {
          const style = getComputedStyle(dialog);
          if (globalThis.namkoDialogEntrance !== undefined) {
            globalThis.namkoDialogEntrance.props = style.transitionProperty;
            const value = prop === "translate" ? style.translate : style.scale;
            if (value !== "" && value !== "none") globalThis.namkoDialogEntrance.animated = true;
            if (!globalThis.namkoDialogEntrance.animated) requestAnimationFrame(sample);
          }
        } else {
          requestAnimationFrame(sample);
        }
      };
      requestAnimationFrame(sample);
    },
    { target: label, prop: property },
  );
  await open();
  await expect(page.getByRole("dialog", { name: label, exact: true })).toBeVisible();
  await page.waitForFunction(
    ({ target, prop }) => {
      const dialog = document.querySelector(`dialog[open][aria-label="${target}"]`);
      if (dialog === null) return false;
      const style = getComputedStyle(dialog);
      return (prop === "translate" ? style.translate : style.scale) === "none";
    },
    { target: label, prop: property },
  );
  const result = await page.evaluate(() => globalThis.namkoDialogEntrance);
  expect(result?.animated, `Dialog "${label}" must animate ${property}`).toBe(true);
  expect(result?.props, `Dialog "${label}" transitionProperty`).toContain(property);
}
