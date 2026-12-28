import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  captureHaptics,
  dragRow,
  expectBorderLabel,
  expectNoHorizontalOverflow,
  finishButton,
  readHaptics,
  requireBox,
  revealSwipeActions,
  sleep,
  tinyJpegBytes,
  waitForSyncPush,
} from "./helpers";

const manualImageAction = /fotku|obrázek|ilustraci/;

const appleList = (length: number) =>
  Array.from({ length }, (_, index) => ({
    kind: "add" as const,
    item: `item-${index}`,
    name: `Jablko ${index}`,
    unit: "kg",
    amount: 1,
  }));
const apples = appleList(24);

const buyApple = (index: number, purchase = `purchase-${index}`) => ({
  kind: "buy" as const,
  item: `item-${index}`,
  unit: "kg",
  amount: 1,
  purchase,
});

/** The harness has no live events, so reconnecting pulls the other shopper's tick. */
async function reconnect(page: Page) {
  await page.context().setOffline(true);
  await page.context().setOffline(false);
}

/** Rows that moved from where the first frame showed them. */
const movedRows = (frames: readonly Record<string, number>[], ignored: readonly number[] = []) =>
  frames.flatMap((frame, index) =>
    Object.entries(frames[0] ?? {}).flatMap(([name, top]) => {
      if (ignored.includes(Number(name))) return [];
      const actual = (frame[name] ?? Number.NaN) - top;
      return Math.abs(actual) <= 1 ? [] : [{ index, name, actual }];
    }),
  );

/** Takes three lines, which makes a row taller than usual. */
const longName = "loupané a nakrájené ve vlastní šťávě bez přidané soli a cukru";

const purchaseNotice = /^V košíku:/;
const anyBought = /^Vrátit /;
const boughtApple = /^Vrátit Jablko/;

/** Records where every unchecked row sits on screen in each animation frame. */
async function trackRows(list: Locator, verb: "Koupeno" | "Vrátit" = "Koupeno") {
  const tracker = await list.evaluateHandle((node, label) => {
    const frames: Record<string, number>[] = [];
    const sample = () => {
      const rows = [...node.querySelectorAll(`[aria-label^="${label} Jablko "]`)];
      frames.push(
        Object.fromEntries(
          rows.map((row) => [
            (row.getAttribute("aria-label") ?? "").replace(`${label} Jablko `, ""),
            row.getBoundingClientRect().top,
          ]),
        ),
      );
      frame = requestAnimationFrame(sample);
    };
    let frame = requestAnimationFrame(sample);
    return { frames, stop: () => cancelAnimationFrame(frame) };
  }, verb);
  return async () => {
    const frames = await tracker.evaluate((running) => {
      running.stop();
      return running.frames;
    });
    await tracker.dispose();
    return frames;
  };
}

async function exerciseHoldAndDrag(page: Page, row: Locator): Promise<void> {
  const dialog = page.getByRole("dialog");
  await row.hover();
  await page.mouse.down();
  await sleep(330);
  await page.mouse.up();
  await sleep(200);
  await expect(dialog, "Interrupted hold must not open a dialog").toBeHidden();
  await expect(
    page.getByLabel("Koupeno Hrušky", { exact: true }),
    "Interrupted hold must not buy item",
  ).toBeVisible();

  await captureHaptics(page);
  await row.hover();
  await page.mouse.down();
  await sleep(560);
  await expect(dialog, "Picker must not appear before release").toBeHidden();
  await page.mouse.up();
  await expect(dialog).toBeVisible();

  const pulses = await readHaptics(page);
  expect(
    Array.isArray(pulses[0]),
    `Expected hold haptic pattern, got ${JSON.stringify(pulses)}`,
  ).toBe(true);
  expect(pulses.filter((p) => p === 6)).toHaveLength(1);
  expect(pulses.at(-1)).toBe(6);

  await expect(dialog.getByText("Kolik berete?", { exact: true })).toBeVisible();
  const count = dialog.getByLabel("Počet balení", { exact: true });
  const minus = dialog.getByLabel("Ubrat balení", { exact: true });
  const plus = dialog.getByLabel("Přidat balení", { exact: true });
  const minusBox = await requireBox(minus, "stepper minus");
  const countBox = await requireBox(count, "stepper count");
  const plusBox = await requireBox(plus, "stepper plus");
  expect(minusBox.x + minusBox.width).toBeLessThanOrEqual(countBox.x + 1);
  expect(countBox.x + countBox.width).toBeLessThanOrEqual(plusBox.x + 1);
  await expectBorderLabel(
    dialog,
    "Obsah balení",
    dialog.getByLabel("Obsah balení", { exact: true }),
  );
  const customUnit = dialog.getByRole("combobox", { name: "Jednotka", exact: true });
  await expectBorderLabel(dialog, "Jednotka", customUnit);
  await expectBorderLabel(
    dialog,
    "Název balení",
    dialog.getByLabel("Název balení", { exact: true }),
  );
  await customUnit.click();
  await expect(dialog.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await plus.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const box = await requireBox(row, "Hrušky row");
  const potato = page.getByText("Brambory", { exact: true });
  const target = await requireBox(potato, "Brambory row");
  expect(target.y, "Expected pears below potatoes").toBeLessThan(box.y);

  const movedPromise = waitForSyncPush(page, "move");
  await dragRow(page, box, target);
  await movedPromise;
  await page.waitForFunction(() => {
    const pears = document.querySelector('[aria-label="Koupeno Hrušky"]');
    const potatoes = document.querySelector('[aria-label="Koupeno Brambory"]');
    return (
      pears !== null &&
      potatoes !== null &&
      (pears.compareDocumentPosition(potatoes) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    );
  });
  await expect(dialog, "Drag must not also open a dialog").toBeHidden();
}

test.describe("mobile shopping interactions", () => {
  test.use({ viewport: { width: 320, height: 740 } });

  test("a budget-paused illustration without a photo stays idle in the list and editor", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({ item: "chickpeas", name: "Chickpeas" });
    const key = "ingredient:chickpeas";
    await page.route("**/api/enrichment?*", (route) =>
      route.fulfill({
        json: {
          revision: 1,
          locales: ["cs", "uk"],
          translations: { [key]: { cs: "Cizrna" } },
          entities: {
            [key]: { conceptId: "peas", source: "auto", status: "pending", sharedCount: 1 },
          },
          concepts: { peas: { id: "peas", kind: "ingredient", slug: "peas", variants: {} } },
        },
      }),
    );
    await page.goto(`${origin}/app/list`);
    // The translated name proves the pending manifest has reached the row.
    const row = page.getByText("Cizrna", { exact: true });
    await expect(row).toBeVisible();
    const loading = page.getByLabel("Načítám fotku…", { exact: true });
    await expect(loading).toHaveCount(0);
    await revealSwipeActions(page, row, "Cizrna");
    await page.getByLabel("Upravit Cizrna", { exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(loading).toHaveCount(0);
  });

  for (const scenario of ["generated", "pending", "unavailable"] as const) {
    test(`Tuňák shows the same image in the row and read-only editor when the icon is ${scenario}`, async ({
      connectedPage: page,
      household,
      origin,
    }) => {
      const tuna = { item: "tuna", name: "Tuňák" };
      await household.seedShoppingItem(
        scenario === "generated" ? tuna : { ...tuna, photoId: "tuna-legacy" },
      );
      const sha256 = "a".repeat(64);
      await page.route("**/api/enrichment?*", (route) =>
        route.fulfill({
          json: {
            revision: 1,
            locales: ["cs", "uk"],
            translations: {},
            entities: {
              "ingredient:tuna": {
                conceptId: "fish",
                source: "auto",
                status: scenario === "pending" ? "pending" : "ready",
                sharedCount: 1,
              },
            },
            concepts: {
              fish: {
                id: "fish",
                kind: "ingredient",
                slug: "fish",
                variants:
                  scenario === "pending"
                    ? {}
                    : { icon: { sha256, contentType: "image/jpeg", width: 1, height: 1 } },
              },
            },
          },
        }),
      );
      await page.route(`**/api/enrichment/blobs/${sha256}`, (route) =>
        scenario === "unavailable"
          ? route.fulfill({ status: 404 })
          : route.fulfill({ contentType: "image/jpeg", body: Buffer.from(tinyJpegBytes) }),
      );
      const manifest = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/enrichment",
      );
      await page.goto(`${origin}/app/list`);
      await manifest;
      const icon = page.locator('img[alt="Fotka: Tuňák"]');
      await expect(icon).toBeVisible();
      const src = await icon.getAttribute("src");
      if (!src) throw new Error("Missing tuna image");
      await revealSwipeActions(page, page.getByText("Tuňák", { exact: true }), "Tuňák");
      await page.locator('[aria-label^="Upravit"][aria-label*="Tuňák"]').click();
      const dialog = page.getByRole("dialog");
      const preview = dialog.locator("img");
      await expect(preview).toHaveAttribute("src", src);
      await preview.click({ delay: 750 });
      await expect(dialog.getByLabel("Název", { exact: true })).toHaveValue("Tuňák");
      await expect(dialog.getByRole("button", { name: manualImageAction })).toHaveCount(0);
    });
  }

  for (const { source, position, ticked, scroll, shopping } of [
    { source: "local", position: "lower", ticked: 23, scroll: "bottom", shopping: "me" },
    { source: "local", position: "upper", ticked: 12, scroll: 600, shopping: "me" },
    { source: "local", position: "lower", ticked: 15, scroll: 600, shopping: "me" },
    { source: "remote", position: "upper", ticked: 12, scroll: 600, shopping: "me" },
    { source: "remote", position: "lower", ticked: 15, scroll: 600, shopping: "me" },
    { source: "remote", position: "above", ticked: 2, scroll: 600, shopping: "me" },
    { source: "remote", position: "below", ticked: 22, scroll: 600, shopping: "me" },
    // The first tick of a trip also changes who is shopping, above the list.
    { source: "local", position: "lower", ticked: 22, scroll: "bottom", shopping: "another" },
    { source: "local", position: "upper", ticked: 12, scroll: 600, shopping: "another" },
    { source: "local", position: "lower", ticked: 15, scroll: 600, shopping: "another" },
    { source: "remote", position: "upper", ticked: 12, scroll: 600, shopping: "nobody" },
    { source: "remote", position: "lower", ticked: 15, scroll: 600, shopping: "nobody" },
  ] as const) {
    test(`a ${source} tick ${position} the middle at ${scroll} while ${shopping} shops moves the fewest rows on every frame`, async ({
      connectedPage: page,
      household,
      origin,
    }, testInfo) => {
      await household.push(apples);
      if (shopping === "me")
        await household.push([
          { kind: "add", item: "active-seed", name: "Seed", unit: "ks", amount: 1 },
          { kind: "buy", item: "active-seed", unit: "ks", amount: 1, purchase: "active-me" },
        ]);
      if (shopping === "another")
        await household.pushAsOther([
          { kind: "add", item: "active-seed", name: "Seed", unit: "ks", amount: 1 },
          { kind: "buy", item: "active-seed", unit: "ks", amount: 1, purchase: "active-other" },
        ]);
      await page.goto(`${origin}/app/`);
      // The app opens on the list only for someone already shopping.
      if (shopping !== "me") await page.getByRole("tab", { name: "Nákup", exact: true }).click();
      const list = page.getByLabel("Položky", { exact: true });
      const offset = () => list.evaluate((node) => node.scrollTop);
      await expect.poll(offset).toBeGreaterThan(600);
      const start = scroll === "bottom" ? await offset() : scroll;
      await list.evaluate((node, top) => {
        node.scrollTop = top;
      }, start);
      await expect.poll(offset).toBe(start);
      const row = list.getByLabel(`Koupeno Jablko ${ticked}`, { exact: true });
      const box = await requireBox(row, "ticked row");
      const viewport = await requireBox(list, "list");
      const center = box.y + box.height / 2 - viewport.y;
      const half = center < viewport.height / 2 ? "upper" : "lower";
      expect(center < 0 ? "above" : center > viewport.height ? "below" : half).toBe(position);

      const finish = await trackRows(list);
      if (source === "local") await row.click();
      else {
        await household.pushAsOther([buyApple(ticked, "remote")]);
        await reconnect(page);
      }
      await expect(list.getByLabel(`Vrátit Jablko ${ticked}`, { exact: true })).toBeAttached();
      // Include the layout events that follow the tick.
      await sleep(500);
      const frames = await finish();
      await testInfo.attach("frames.json", { body: JSON.stringify(frames) });

      const first = frames[0] ?? {};
      const gone = frames.findIndex((frame) => frame[ticked] === undefined);
      expect(gone).toBeGreaterThan(0);
      const height = (first[ticked] ?? 0) - (first[ticked - 1] ?? 0);
      expect(height).toBeGreaterThan(40);
      const upper = position === "upper" || position === "above";
      const wrong = frames.flatMap((frame, index) =>
        Object.entries(first).flatMap(([name, top]) => {
          const number = Number(name);
          if (number === ticked) return [];
          const above = number < ticked;
          const shift = index < gone || above !== upper ? 0 : upper ? height : -height;
          const actual = (frame[name] ?? Number.NaN) - top;
          // Ticking the last row gives the one before it the next row's taller top edge.
          const slack = ticked === 23 && number === 22 ? 4.5 : 1;
          return Math.abs(actual - shift) <= slack ? [] : [{ index, name, actual, shift }];
        }),
      );
      expect(wrong).toEqual([]);
    });
  }

  test("only the latest local purchase offers quick undo, including the final item", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.push([...appleList(3), buyApple(0)]);
    await page.goto(`${origin}/app/`);
    const tick = (index: number) => page.getByLabel(`Koupeno Jablko ${index}`, { exact: true });
    const toast = page.getByRole("button", { name: purchaseNotice });
    await expect(tick(1)).toBeVisible();
    await expect(toast).toHaveCount(0);
    await tick(1).click();
    await expect(toast).toHaveAccessibleName("V košíku: Jablko 1. Klepnutím vrátíte");
    await tick(2).click();
    await expect(toast).toHaveAccessibleName("V košíku: Jablko 2. Klepnutím vrátíte");
    await expect(page.getByText("Vše je v košíku!", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: finishButton })).toHaveCount(0);
    await toast.click();
    await expect(tick(2)).toBeVisible();
    await expect(tick(1)).toHaveCount(0);
    await expect(toast).toHaveCount(0);
    await tick(2).click();
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCount(0);
    await expect(page.getByLabel("Vrátit Jablko 2", { exact: true })).toBeAttached();
  });

  for (const width of [320, 412]) {
    test(`the purchase toast floats over the list at ${width}px and leaves the footer alone`, async ({
      connectedPage: page,
      household,
      origin,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      await household.push([...apples]);
      await page.goto(`${origin}/app/list`);
      const list = page.getByLabel("Položky", { exact: true });
      const add = page.getByRole("button", { name: "Přidat položku" });
      const toast = page.getByRole("button", { name: purchaseNotice });
      const row = (index: number) => list.getByLabel(`Koupeno Jablko ${index}`, { exact: true });
      await expect(row(23)).toBeInViewport();
      const before = {
        add: await requireBox(add, "add button"),
        list: await requireBox(list, "shopping list"),
      };
      await row(20).click();
      await expect(toast).toBeVisible();
      await sleep(500);
      expect({
        add: await requireBox(add, "add button"),
        list: await requireBox(list, "shopping list"),
      }).toEqual(before);
      const bounds = await requireBox(toast, "toast");
      expect(bounds.y + bounds.height).toBeLessThan(before.add.y);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 64);
      await page.screenshot({ path: test.info().outputPath("toast.png") });
      // The tick circle beside the toast still works while the toast is showing.
      const last = await requireBox(row(23), "last row");
      await page.mouse.click(last.x + last.width - 24, last.y + last.height / 2);
      await expect(toast).toHaveAccessibleName("V košíku: Jablko 23. Klepnutím vrátíte");
    });
  }

  test("quick ticks in the upper half keep the rows below in place", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.push(apples);
    await page.goto(`${origin}/app/list`);
    const list = page.getByLabel("Položky", { exact: true });
    const offset = () => list.evaluate((node) => node.scrollTop);
    await expect.poll(offset).toBeGreaterThan(600);
    await list.evaluate((node) => {
      node.scrollTop = 600;
    });
    await expect.poll(offset).toBe(600);
    const tick = (index: number) => list.getByLabel(`Koupeno Jablko ${index}`, { exact: true });
    const finish = await trackRows(list);
    await tick(12).click();
    await tick(11).click();
    await expect(list.getByLabel("Vrátit Jablko 11", { exact: true })).toBeAttached();
    await sleep(500);
    const above = Array.from({ length: 13 }, (_, index) => index);
    const frames = await finish();
    expect(movedRows(frames, above)).toEqual([]);
    const lift = (row: number) => (frames.at(-1)?.[row] ?? 0) - (frames[0]?.[row] ?? 0);
    expect(lift(10)).toBeCloseTo(124, 0);
  });

  for (const { total, bought, scroll, ticked = 0, wrapped } of [
    { total: 40, bought: 20, scroll: 1700 },
    { total: 30, bought: 24, scroll: 900 },
    { total: 20, bought: 14, scroll: 330 },
    // The one row left is the taller, highlighted one. Buying a bought item again leaves it.
    { total: 20, bought: 19, scroll: 700, ticked: 5 },
    // A name on three lines, on another row, on the ticked row and on a row bought before.
    { total: 20, bought: 14, scroll: 500, ticked: 1, wrapped: 0 },
    { total: 20, bought: 14, scroll: 500, ticked: 0, wrapped: 0 },
    { total: 20, bought: 14, scroll: 500, ticked: 8, wrapped: 8 },
    // The highlight's larger font wraps the ticked row, or the row it passes to, sooner.
    { total: 20, bought: 14, scroll: 500, ticked: 5, wrapped: 5 },
    { total: 20, bought: 14, scroll: 500, ticked: 5, wrapped: 4 },
  ]) {
    test(`a remote tick keeps the basket still at ${scroll} with ${bought} of ${total} bought, ticking ${ticked} and wrapping ${wrapped ?? "none"}, on every frame`, async ({
      connectedPage: page,
      household,
      origin,
    }) => {
      const buys = Array.from({ length: bought }, (_, index) => buyApple(total - 1 - index));
      const named = appleList(total).map((apple, index) =>
        index === wrapped ? { ...apple, name: `${apple.name} ${longName}` } : apple,
      );
      await household.push([...named, ...buys]);
      await page.goto(`${origin}/app/list`);
      const list = page.getByLabel("Položky", { exact: true });
      await expect(list.getByLabel(`Vrátit Jablko ${total - 1}`, { exact: true })).toBeAttached();
      await expect
        .poll(() =>
          list.evaluate((node, top) => {
            node.scrollTop = top;
            return node.scrollTop;
          }, scroll),
        )
        .toBe(scroll);
      const tall = await list
        .getByRole("checkbox", { name: longName })
        .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height > 70));
      expect(tall).toEqual(wrapped === undefined ? [] : [true]);
      const finish = await trackRows(list, "Vrátit");
      await household.pushAsOther([buyApple(ticked, "remote")]);
      await reconnect(page);
      await expect(list.getByRole("checkbox", { name: boughtApple })).toHaveCount(bought + 1);
      await sleep(500);
      expect(movedRows(await finish())).toEqual([]);
    });
  }

  const rajcata = "Rajčata cherry loupaná v plechovce 400 g";
  for (const { width, row, name, ticked, need, buy, how } of [
    {
      width: 320,
      row: 0,
      ticked: 0,
      name: rajcata,
      need: { unit: "", amount: null },
      buy: { unit: "g", amount: 500 },
      how: "a name bought as 500 g",
    },
    {
      width: 320,
      row: 0,
      ticked: 0,
      name: rajcata,
      buy: { unit: "g", amount: 1000 },
      how: "1 kg bought as 1000 g",
    },
    {
      width: 320,
      row: 0,
      ticked: 0,
      name: "Hladká pšeničná mouka na pečení",
      buy: { label: "2 × 500 g" },
      how: "1 kg bought as packs",
    },
    {
      width: 412,
      row: 0,
      ticked: 0,
      name: rajcata,
      buy: { label: "2 × 500 g" },
      how: "1 kg bought as packs",
    },
    { width: 320, row: 15, ticked: 15, name: rajcata, how: "the highlighted row bought" },
    { width: 320, row: 14, ticked: 15, name: rajcata, how: "the highlight passed on" },
  ]) {
    test.describe(`at ${width} px`, () => {
      test.use({ viewport: { width, height: 740 } });

      test(`a remote tick keeps the basket still on every frame with ${how}`, async ({
        connectedPage: page,
        household,
        origin,
      }) => {
        const items = appleList(30).map((apple, index) =>
          index === row ? { ...apple, name, ...need } : apple,
        );
        const buys = Array.from({ length: 14 }, (_, index) => buyApple(29 - index));
        await household.push([...items, ...buys]);
        await page.goto(`${origin}/app/list`);
        const list = page.getByLabel("Položky", { exact: true });
        await expect(list.getByLabel("Vrátit Jablko 29", { exact: true })).toBeAttached();
        const scroll = () =>
          list.evaluate((node) => {
            node.scrollTop = 1200;
            return node.scrollTop;
          });
        await expect.poll(scroll).toBe(1200);
        const finish = await trackRows(list, "Vrátit");
        await household.pushAsOther([{ ...buyApple(ticked, "remote"), ...buy }]);
        await reconnect(page);
        await expect(list.getByRole("checkbox", { name: anyBought })).toHaveCount(15);
        await sleep(500);
        expect(movedRows(await finish())).toEqual([]);
      });
    });
  }

  for (const { mine, late, scroll } of [
    { mine: 12, late: [1], scroll: 772 },
    { mine: 12, late: [4], scroll: 772 },
    { mine: 12, late: [1, 1], scroll: 772 },
    { mine: 19, late: [1], scroll: 424 },
  ]) {
    test(`older ticks syncing late in groups of ${late.join(" then ")} keep a basket of ${mine} still on every frame`, async ({
      connectedPage: page,
      household,
      origin,
    }) => {
      await page.setViewportSize({ width: 320, height: 740 });
      const buys = Array.from({ length: mine }, (_, index) => buyApple(23 - index));
      await household.push([...apples, ...buys]);
      await page.goto(`${origin}/app/list`);
      const list = page.getByLabel("Položky", { exact: true });
      await expect(list.getByRole("checkbox", { name: anyBought })).toHaveCount(mine);
      const scrolled = () =>
        list.evaluate((node, top) => {
          node.scrollTop = top;
          return node.scrollTop;
        }, scroll);
      await expect.poll(scrolled).toBe(scroll);
      const finish = await trackRows(list, "Vrátit");
      for (const [group, size] of late.entries()) {
        const older = Array.from({ length: size }, (_, index) =>
          buyApple(group + index, `late-${group}-${index}`),
        );
        await household.pushAsOther(older, 100);
        await reconnect(page);
      }
      const total = late.reduce((sum, size) => sum + size, mine);
      await expect(list.getByRole("checkbox", { name: anyBought })).toHaveCount(total);
      await sleep(500);
      expect(movedRows(await finish())).toEqual([]);
    });
  }

  test("a tick that fails to save moves nothing and can be tapped again", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.push(apples);
    await page.goto(`${origin}/app/list`);
    const list = page.getByLabel("Položky", { exact: true });
    await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(600);
    const row = list.getByLabel("Koupeno Jablko 23", { exact: true });
    await expect(row).toBeInViewport();
    await page.evaluate(() => {
      const { add, put } = IDBObjectStore.prototype;
      const full = new WeakSet<IDBTransaction>();
      // A full disk accepts the request and then aborts its transaction.
      const aborting = (write: typeof put) =>
        function (this: IDBObjectStore, ...input: Parameters<typeof put>) {
          const request = write.apply(this, input);
          const { transaction } = this;
          if (!full.has(transaction)) queueMicrotask(() => transaction.abort());
          full.add(transaction);
          return request;
        };
      Object.assign(IDBObjectStore.prototype, { add: aborting(add), put: aborting(put) });
      globalThis.addEventListener("storage-restored", () => {
        Object.assign(IDBObjectStore.prototype, { add, put });
      });
    });
    const finish = await trackRows(list);
    await row.click();
    const note = page.getByText("Změnu se nepodařilo uložit", { exact: true });
    await expect(note).toBeVisible();
    await expect(page.getByRole("button", { name: purchaseNotice })).toHaveCount(0);
    await sleep(500);
    expect(movedRows(await finish())).toEqual([]);

    await page.evaluate(() => globalThis.dispatchEvent(new Event("storage-restored")));
    await row.click();
    await expect(list.getByLabel("Vrátit Jablko 23", { exact: true })).toBeAttached();
    await expect(note).toHaveCount(0);
  });

  test("a tick both shoppers made asks for a decision without moving a row", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.push(apples);
    await page.goto(`${origin}/app/list`);
    const list = page.getByLabel("Položky", { exact: true });
    const offset = () => list.evaluate((node) => node.scrollTop);
    await expect.poll(offset).toBeGreaterThan(600);
    await list.evaluate((node) => {
      node.scrollTop = 600;
    });
    await expect.poll(offset).toBe(600);
    await page.context().setOffline(true);
    await list.getByLabel("Koupeno Jablko 12", { exact: true }).click();
    await expect(list.getByLabel("Vrátit Jablko 12", { exact: true })).toBeAttached();
    await sleep(500);
    const finish = await trackRows(list);
    await household.pushAsOther([buyApple(12, "remote")]);
    await page.context().setOffline(false);
    await expect(page.getByRole("button", { name: "K rozhodnutí", exact: true })).toBeVisible();
    await sleep(500);
    expect(movedRows(await finish())).toEqual([]);
  });

  test("adds an item, handles hold/haptics/drag reorder, swipe edit, undo and toast expiry", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedShoppingItem({
      item: "item-brambory",
      name: "Brambory",
      photoId: "photo-brambory",
    });

    await page.goto(`${origin}/app/list`);
    await expect(page.getByLabel("Fotka: Brambory", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
    const field = page.getByPlaceholder("Např. jogurt");
    await expect(field).toBeVisible();
    // Saving after a reload also has no previous screen to pop.
    await page.reload();
    await expect(field).toBeVisible();

    const unit = page.getByRole("combobox", { name: "Jednotka", exact: true });
    await expect(unit, "Unit keyboard must start in lowercase").toHaveAttribute(
      "autocapitalize",
      "none",
    );
    // A new item starts as one piece, with a shortlist ahead of the full unit list.
    const amount = page.getByLabel("Množství", { exact: true });
    await expect(amount).toHaveValue("1");
    await expect(unit).toHaveValue("ks");
    await unit.click();
    await expect(page.getByRole("option", { name: "kilogram" })).toBeVisible();
    await expect(page.getByRole("option", { name: "lžíce" })).toHaveCount(0);
    await page.getByRole("option", { name: "Další jednotky", exact: true }).click();
    await expect(page.getByRole("option", { name: "lžíce" })).toBeVisible();
    await unit.fill("balení");
    await expect(page.getByRole("option", { name: "+ Přidat „balení“", exact: true })).toHaveCount(
      0,
    );
    await page.getByRole("option", { name: "balení", exact: true }).click();
    await expect(unit).toHaveValue("balení");
    // Clearing both fields still records a need without an amount.
    await unit.fill("");
    await page.keyboard.press("Escape");
    await amount.fill("");
    const placeholderColor = await field.evaluate(
      (element) => getComputedStyle(element, "::placeholder").color,
    );
    expect(placeholderColor).toBe("rgb(89, 99, 88)");

    await field.fill("Hrušky");
    await expect(page.getByRole("button", { name: manualImageAction })).toHaveCount(0);
    const savedPromise = waitForSyncPush(page, "add", "Hrušky");
    await page.getByRole("button", { name: "Přidat na seznam" }).click();
    await savedPromise;

    const row = page.getByText("Hrušky", { exact: true });
    await expect(row).toBeVisible();
    await exerciseHoldAndDrag(page, row);

    await revealSwipeActions(page, row, "Hrušky");
    await page.locator('[aria-label^="Upravit"][aria-label*="Hrušky"]').click();
    const dialog = page.getByRole("dialog");
    const nameInput = dialog.getByLabel("Název", { exact: true });
    await expect(nameInput).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Jednotka", exact: true })).toBeVisible();
    await expect(dialog.getByText("Uložit", { exact: true })).toBeHidden();

    const scrollLeft = await page
      .getByLabel("Položky", { exact: true })
      .evaluate((list) => list.scrollLeft);
    expect(scrollLeft, "Swiping must not horizontally shift the list").toBe(0);

    await nameInput.fill("Hrušky zelené");
    await expect(dialog.getByRole("button", { name: manualImageAction })).toHaveCount(0);
    await page.mouse.click(10, 12);
    await expect(dialog).toBeHidden();

    const renamed = page.getByText("Hrušky zelené", { exact: true });
    await expect(renamed).toBeVisible();
    await revealSwipeActions(page, renamed, "Hrušky zelené");
    const trash = page.locator('[aria-label^="Odebrat"][aria-label*="Hrušky"]');
    await trash.click();
    const toast = page.getByRole("button", { name: "Odebráno: Hrušky zelené. Vrátit" });
    await expect(renamed).toBeHidden();
    await toast.click();
    await expect(renamed).toBeVisible();

    const phone = page.viewportSize() ?? { width: 320, height: 740 };
    await page.setViewportSize({ width: 965, height: 810 });
    await renamed.click({ delay: 600 });
    await expect(dialog.getByText("Kolik berete?", { exact: true })).toBeVisible();
    const close = dialog
      .getByRole("button", { name: "Zavřít", exact: true })
      .filter({ has: page.locator("svg") });
    const closeBox = await requireBox(close, "unfolded picker close button");
    expect(closeBox.x).toBeGreaterThanOrEqual(500);
    expect(closeBox.width).toBeGreaterThanOrEqual(44);
    expect(closeBox.height).toBeGreaterThanOrEqual(44);
    await close.click();
    await expect(dialog).toBeHidden();
    await page.setViewportSize(phone);

    await revealSwipeActions(page, renamed, "Hrušky zelené");
    await trash.click();
    await expect(toast).toBeVisible();
    const start = Date.now();
    await expect(toast).toBeHidden({ timeout: 8000 });
    expect(Date.now() - start, "Undo toast expired too early").toBeGreaterThanOrEqual(4000);
    await expect(renamed).toBeHidden();
  });

  test("a saved fractional unit follows the amount even on focus", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.push([
      { kind: "unit", unit: "bochníku" },
      { kind: "add", item: "apple", name: "Jablko", amount: 1, unit: "kg" },
    ]);
    await page.goto(`${origin}/app/list`);
    await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
    await page.getByPlaceholder("Např. jogurt").fill("Chleba");
    const unit = page.getByRole("combobox", { name: "Jednotka", exact: true });
    const amount = page.getByLabel("Množství", { exact: true });
    await unit.fill("boch");
    await page.getByRole("option", { name: "bochníku", exact: true }).click();
    const checkForm = async (value: string, label: string) => {
      await amount.fill(value);
      await unit.click();
      await expect(unit).toHaveValue(label);
    };
    await checkForm("1", "bochník");
    await checkForm("2", "bochníky");
    await checkForm("5", "bochníků");
    await checkForm("0,5", "bochníku");
    await unit.fill("boch");
    await expect(unit).toHaveValue("boch");
  });

  test("a piece ticks at once and a pack need asks for count and size", async ({
    connectedPage: page,
    origin,
  }) => {
    await page.goto(`${origin}/app/list`);
    const dialog = page.getByRole("dialog");
    const list = page.getByLabel("Položky", { exact: true });
    const addItem = async (name: string, fill: () => Promise<void>) => {
      await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
      await page.getByPlaceholder("Např. jogurt").fill(name);
      await fill();
      const saved = waitForSyncPush(page, "add", name);
      await page.getByRole("button", { name: "Přidat na seznam" }).click();
      await saved;
      await expect(dialog).toBeHidden();
    };
    const unit = page.getByRole("combobox", { name: "Jednotka", exact: true });

    await addItem("Mouka", async () => {
      await page.getByLabel("Množství", { exact: true }).fill("2");
      await unit.click();
      await page.getByRole("option", { name: "balení", exact: true }).click();
      await expect(unit).toHaveValue("balení");
    });
    await addItem("Rohlík", () => Promise.resolve());

    // One piece shows no amount and ticks without a sheet.
    const roll = list.getByLabel("Koupeno Rohlík", { exact: true });
    await expect(roll).not.toContainText("ks");
    await expect(roll).not.toContainText("1");
    const bought = waitForSyncPush(page, "buy");
    await roll.click();
    await bought;
    await expect(dialog).toBeHidden();
    await expect(list.getByLabel("Vrátit Rohlík", { exact: true })).toBeVisible();

    const flour = list.getByLabel("Koupeno Mouka", { exact: true });
    await expect(flour).toContainText("2 balení");
    await flour.click();
    await expect(dialog.getByText("Kolik balení berete?", { exact: true })).toBeVisible();
    const count = dialog.getByLabel("Počet balení", { exact: true });
    await expect(count).toHaveValue("2");
    const skip = dialog.getByRole("button", { name: "Přeskočit velikost", exact: true });
    await expect(skip).toBeEnabled();
    await expect(dialog.getByRole("button", { name: "Do košíku", exact: true })).toBeDisabled();
    await dialog.getByLabel("Ubrat balení", { exact: true }).click();
    await expect(count).toHaveValue("1");
    await dialog.getByLabel("Obsah balení", { exact: true }).fill("500");
    await dialog.getByRole("combobox", { name: "Jednotka", exact: true }).fill("g");
    await page.keyboard.press("Escape");
    const sized = waitForSyncPush(page, "buy");
    await dialog.getByRole("button", { name: "Do košíku · 1 × 500 g", exact: true }).click();
    await sized;
    await expect(dialog).toBeHidden();
    await expect(list.getByLabel("Vrátit Mouka", { exact: true })).toContainText("1 × 500 g");

    await expect(
      page.getByRole("button", { name: "V košíku: Mouka. Klepnutím vrátíte" }),
    ).toBeVisible();

    // The remaining pack offers the size just bought and can go without one.
    await expect(flour).toContainText("1 balení");
    await flour.click();
    await expect(count).toHaveValue("1");
    const known = dialog.getByRole("button", { name: "500 g", exact: true });
    await expect(known).toHaveAttribute("aria-selected", "true");
    await expect(
      dialog.getByRole("button", { name: "Do košíku · 1 × 500 g", exact: true }),
    ).toBeEnabled();
    const skipped = waitForSyncPush(page, "buy");
    await skip.click();
    await skipped;
    await expect(dialog).toBeHidden();
    const basket = list.getByLabel("Vrátit Mouka", { exact: true });
    await expect(basket).toHaveCount(2);
    await expect(basket.first()).toContainText("1 balení");

    // Undo returns the pack to the list.
    await basket.first().click();
    await expect(flour).toContainText("1 balení");
  });

  test("a cup need asks for its size in millilitres before buying", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const name = "Smetana na vaření";
    await household.push([
      { kind: "unit", unit: "kelímek" },
      { kind: "add", item: "cream", name, amount: 2, unit: "kelímek" },
    ]);
    await page.goto(`${origin}/app/list`);
    const dialog = page.getByRole("dialog");
    const list = page.getByLabel("Položky", { exact: true });
    const cream = list.getByLabel(`Koupeno ${name}`, { exact: true });
    const basket = list.getByLabel(`Vrátit ${name}`, { exact: true });
    const contents = dialog.getByLabel("Obsah kelímku", { exact: true });
    const unit = dialog.getByRole("combobox", { name: "Jednotka", exact: true });
    const skip = dialog.getByRole("button", { name: "Přeskočit velikost", exact: true });

    await cream.click();
    await expect(dialog.getByText("Kolik kelímků berete?", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Jak velký je jeden kelímek?", { exact: true })).toBeVisible();
    await expect(basket).toBeHidden();
    await expect(contents).toHaveValue("");
    await expect(unit).toHaveValue("mililitr");
    await expect(dialog.getByRole("alert")).toBeHidden();
    await expect(dialog.getByRole("button", { name: "Do košíku", exact: true })).toBeDisabled();
    await expect(skip).toBeEnabled();

    await dialog.getByLabel("Ubrat kelímek", { exact: true }).click();
    await expect(dialog.getByLabel("Počet kelímků", { exact: true })).toHaveValue("1");
    await contents.fill("200");
    const sized = waitForSyncPush(page, "buy");
    await dialog.getByRole("button", { name: "Do košíku · 1 × 200 ml", exact: true }).click();
    await sized;
    await expect(dialog).toBeHidden();
    await expect(basket).toContainText("1 × 200 ml");

    // The remaining cup starts from the size just bought, which stays editable and optional.
    await cream.click();
    await expect(contents).toHaveValue("200");
    await expect(unit).toHaveValue("ml");
    await contents.fill("250");
    await expect(
      dialog.getByRole("button", { name: "Do košíku · 1 × 250 ml", exact: true }),
    ).toBeEnabled();
    const skipped = waitForSyncPush(page, "buy");
    await skip.click();
    await skipped;
    await expect(dialog).toBeHidden();
    await expect(cream).toBeHidden();
    await expect(basket).toHaveCount(2);
    await expect(basket.first()).toContainText("1 kelímek");
  });

  test("preserves scroll position when swiping a wrapped item in a scrolled list", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    const wrappedName = "Rajčata cherry loupaná v plechovce 400 g";
    const items = ["Brambory", wrappedName, ...Array.from({ length: 9 }, (_, i) => `Jablko ${i}`)];
    await household.push([
      ...items.map((name, index) => ({
        kind: "add" as const,
        item: `item-${index}`,
        name,
        unit: "",
        amount: null,
      })),
    ]);

    await page.goto(`${origin}/app/list`);
    const list = page.getByLabel("Položky", { exact: true });
    const row = page.getByText(wrappedName, { exact: true });
    await expect(row).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    const top = await list.evaluate((node) => node.scrollTop);
    await revealSwipeActions(page, row, wrappedName);
    expect(
      await list.evaluate((node) => node.scrollTop),
      "Revealing actions on a wrapped name moved the list",
    ).toBe(top);

    const next = "Jablko 8";
    await revealSwipeActions(page, page.getByText(next, { exact: true }), next);
  });
});

async function tapOptionWithPrematureBlur(
  page: Page,
  optionName: string,
  blurMode: "null" | "option",
): Promise<{ readonly pointerDownPrevented: boolean; readonly mouseDownPrevented: boolean }> {
  const option = page.getByRole("option", { name: optionName, exact: true });
  await option.scrollIntoViewIfNeeded();
  const handle = await option.elementHandle();
  if (handle === null) throw new Error(`Missing option ${optionName}`);
  const result = await page.evaluate(
    async ({ target, mode }) => {
      const input = document.querySelector('[role="combobox"][aria-label="Jednotka"]');
      if (!(input instanceof HTMLInputElement)) throw new Error("Missing Jednotka input");
      const rect = target.getBoundingClientRect();
      const coords = {
        clientX: rect.x + rect.width / 2,
        clientY: rect.y + rect.height / 2,
        bubbles: true,
        cancelable: true,
      };
      const pointerDown = new PointerEvent("pointerdown", {
        ...coords,
        pointerType: "touch",
        isPrimary: true,
      });
      target.dispatchEvent(pointerDown);
      target.dispatchEvent(
        new PointerEvent("pointerup", { ...coords, pointerType: "touch", isPrimary: true }),
      );
      // WebKit iOS bug 322721: synthetic mousedown and input blur can fire after pointerup before click.
      const mouseDown = new MouseEvent("mousedown", coords);
      target.dispatchEvent(mouseDown);
      if (mode === "option" && target instanceof HTMLElement) {
        target.focus();
      } else {
        input.blur();
      }
      // Yield a frame so React would commit and unmount an unguarded listbox before click arrives.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      target.dispatchEvent(new MouseEvent("mouseup", coords));
      target.dispatchEvent(new MouseEvent("click", coords));
      return {
        pointerDownPrevented: pointerDown.defaultPrevented,
        mouseDownPrevented: mouseDown.defaultPrevented,
      };
    },
    { target: handle, mode: blurMode },
  );
  await handle.dispose();
  return result;
}

test.describe("shopping list touch scrolling", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  // The shorter flick releases above the edge, so only momentum can reach it.
  for (const [gesture, gap, distances] of [
    ["drag", 100, [0, 40, 100, 160, 220, 280]],
    ["flick", 180, [0, 35, 75, 120]],
  ] as const) {
    test(`a ${gesture} stops at the last unchecked item and a second swipe reveals the basket`, async ({
      connectedPage: page,
      household,
      origin,
    }) => {
      await household.push([...apples, buyApple(0)]);
      await page.goto(`${origin}/app/`);
      const list = page.getByLabel("Položky", { exact: true });
      const offset = () => list.evaluate((node) => node.scrollTop);
      await expect.poll(offset).toBeGreaterThan(300);
      const edge = await offset();
      await list.evaluate((node, amount) => {
        node.scrollTop -= amount;
      }, gap);
      await expect.poll(offset).toBe(edge - gap);
      const box = await requireBox(list, "shopping list");
      const session = await page.context().newCDPSession(page);
      const swipe = async () => {
        const start = Date.now() / 1000;
        for (const [index, distance] of distances.entries()) {
          await session.send("Input.dispatchTouchEvent", {
            type: distance === 0 ? "touchStart" : "touchMove",
            timestamp: start + index * 0.016,
            touchPoints: [{ x: box.x + 80, y: box.y + box.height - 30 - distance }],
          });
        }
        await session.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
          timestamp: start + distances.length * 0.016,
        });
      };
      try {
        await swipe();
        await expect.poll(offset).toBe(edge);
        await sleep(900);
        expect(await offset()).toBe(edge);
        await swipe();
        await expect(list.getByLabel("Vrátit Jablko 0", { exact: true })).toBeInViewport();
      } finally {
        await session.detach();
      }
    });
  }
});

test.describe("mobile shopping touch unit picker", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("selects scrolled unit option even when touch blurs input before click (iOS WebKit)", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.push([
      { kind: "unit", unit: "konzervy" },
      { kind: "add", item: "item-brambory", name: "Brambory", unit: "kg", amount: 1 },
    ]);

    await page.goto(`${origin}/app/list`);
    await page.getByRole("button", { name: "Přidat položku", exact: true }).tap();
    const nameField = page.getByPlaceholder("Např. jogurt");
    await expect(nameField).toBeVisible();
    await expect(nameField).toBeFocused();
    await page.keyboard.type("Cizrna");
    await expect(nameField).toHaveValue("Cizrna");
    await page.getByLabel("Množství", { exact: true }).fill("2");

    const unit = page.getByRole("combobox", { name: "Jednotka", exact: true });
    const listbox = page.getByRole("listbox", { name: "Jednotka", exact: true });

    // First tap: open full list, scroll to "konzervy", and survive blur-to-null before click.
    await unit.tap();
    await expect(listbox).toBeVisible();
    await expect(page.getByRole("option", { name: "konzervy", exact: true })).toHaveCount(0);
    await page.getByRole("option", { name: "Další jednotky", exact: true }).tap();
    await expect(listbox).toBeVisible();
    const first = await tapOptionWithPrematureBlur(page, "konzervy", "null");
    expect(first.pointerDownPrevented).toBe(true);
    expect(first.mouseDownPrevented).toBe(true);
    await expect(unit).toHaveValue("konzervy");
    await expect(listbox).toBeHidden();

    // Second tap: filter with "k", scroll to "konzervy", and survive focus-to-option blur before click.
    await unit.tap();
    await unit.fill("k");
    await expect(listbox).toBeVisible();
    const second = await tapOptionWithPrematureBlur(page, "konzervy", "option");
    expect(second.pointerDownPrevented).toBe(true);
    expect(second.mouseDownPrevented).toBe(true);
    await expect(unit).toHaveValue("konzervy");
    await expect(listbox).toBeHidden();

    // Releasing outside the listbox never leaves it stuck open on blur.
    await unit.tap();
    await unit.fill("k");
    await expect(listbox).toBeVisible();
    const option = page.getByRole("option", { name: "konzervy", exact: true });
    await option.scrollIntoViewIfNeeded();
    const box = await requireBox(option, "konzervy option");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(2, 2);
    await page.mouse.up();
    await nameField.focus();
    await expect(listbox).toBeHidden();
  });
});
