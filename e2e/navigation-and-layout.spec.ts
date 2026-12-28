import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { expectNoHorizontalOverflow, requireBox } from "./helpers";

async function expectRailTransitions(page: Page): Promise<void> {
  const pane = page.getByTestId("section-pane");
  await pane.evaluate((node) => {
    if (getComputedStyle(node).overflow !== "hidden") throw new Error("Unclipped rail content");
    const capture = () => {
      const view = node.querySelector('[data-testid="section-view"]');
      if (view === null) return;
      const matrix = new DOMMatrix(getComputedStyle(view).transform);
      if (matrix.m42 !== 0) node.dataset["entry"] = String(Math.sign(matrix.m42));
      if (matrix.m41 !== 0) node.dataset["horizontal"] = "true";
    };
    new MutationObserver(capture).observe(node, {
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });
  });

  for (const [name, direction] of [
    ["Kuchařka", -1],
    ["Domácnost", 1],
    ["Spíž", -1],
    ["Nákup", -1],
  ] as const) {
    await page.getByRole("tab", { name }).click();
    await expect(page.getByRole("tab", { name, selected: true })).toBeVisible();
    await page.waitForFunction((sign) => {
      const node = document.querySelector<HTMLElement>('[data-testid="section-pane"]');
      const view = node?.querySelector('[data-testid="section-view"]');
      if (node === null || view === null || view === undefined) return false;
      return (
        node.dataset["entry"] === String(sign) &&
        new DOMMatrix(getComputedStyle(view).transform).m42 === 0
      );
    }, direction);
    await expect(pane, "Rail moved sideways").not.toHaveAttribute("data-horizontal");
    await pane.evaluate((node) => {
      node.removeAttribute("data-entry");
    });
  }
}

async function expectAlignedEmptyTabs(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const positions: string[] = [];
  for (const [name, message] of [
    ["Kuchařka", "Zatím žádné recepty"],
    ["Spíž", "Zatím žádné návrhy"],
    ["Nákup", "Nákupní seznam je prázdný"],
  ] as const) {
    await page.getByRole("tab", { name, exact: true }).click();
    const state = page.getByTestId("empty-state").filter({ hasText: message });
    await expect(state).toBeVisible();
    const icon = await requireBox(state.locator("svg"), `${name} empty-state icon`);
    const text = await requireBox(state.getByText(message, { exact: true }), `${name} empty text`);
    positions.push(
      [icon.x, icon.y, text.x + text.width / 2, text.y].map((v) => Math.round(v)).join(","),
    );
  }
  expect(
    new Set(positions).size,
    `Empty states shifted between tabs: ${positions.join(" | ")}`,
  ).toBe(1);
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

test.describe("empty pantry history below the fold", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps empty history message close to search field below the fold on Spíž", async ({
    connectedPage: page,
    origin,
  }) => {
    await page.goto(`${origin}/app/restock`);
    const search = page.getByPlaceholder("Hledat v nákupech");
    await search.scrollIntoViewIfNeeded();
    const message = page.getByText("Zatím tu nejsou žádné nákupy.", { exact: true });
    await expect(message).toBeVisible();
    const field = await requireBox(search, "history search");
    const text = await requireBox(message, "empty history message");
    expect(text.y - field.y - field.height).toBeLessThanOrEqual(32);
  });
});

test.describe("mobile shell, responsive navigation and rail motion", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("aligns empty states, phone tab bars, wide rail transitions, reduced motion and add sheet", async ({
    connectedPage: page,
    origin,
  }) => {
    await page.goto(`${origin}/app/`);
    await expect(page.getByText("Kde začít?", { exact: true })).toBeVisible();
    await expect(page.getByText("Přidat první recept", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole("tab", { name: "Nákup", exact: true }).click();
    await expect(page.getByText("První nákup", { exact: true })).toBeVisible();
    await expectAlignedEmptyTabs(page);
    await expect(page.getByText("Přidat první recept", { exact: true })).toBeVisible();
    await expect(page.getByText("Doplnit zásoby", { exact: true })).toBeVisible();

    for (const [width, height] of [
      [390, 844],
      [320, 640],
      [430, 932],
      [500, 932],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(
        ({ w, h }) => {
          const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
          const button = document
            .querySelector('[aria-label="Přidat položku"]')
            ?.getBoundingClientRect();
          const heading = document.querySelector('[role="heading"]')?.getBoundingClientRect();
          if (
            button === undefined ||
            heading === undefined ||
            heading.height < 24 ||
            heading.top < 40 ||
            heading.bottom > button.top ||
            button.height < 44 ||
            button.bottom < h - 115 ||
            tabs.length !== 5
          ) {
            return false;
          }
          const tablist = document.querySelector('[role="tablist"]')?.getBoundingClientRect();
          const boxes = tabs.map((tab) => tab.getBoundingClientRect());
          const center = boxes[2];
          const edge = boxes[0];
          const last = boxes[4];
          if (
            tablist === undefined ||
            center === undefined ||
            edge === undefined ||
            last === undefined
          ) {
            return false;
          }
          const minInset = w <= 365 ? 6 : 14;
          const maxInset = w <= 365 ? 12 : 20;
          const minHomeSize = w <= 365 ? 60 : 66;
          const centeredHome =
            Math.abs(center.left + center.width / 2 - w / 2) < 8 &&
            center.top <= tablist.top - 8 &&
            center.top >= button.bottom + 8 &&
            center.top < edge.top &&
            center.height >= minHomeSize &&
            Math.abs(center.width - center.height) <= 2 &&
            Math.abs(tablist.width - w) < 2 &&
            edge.left >= minInset &&
            edge.left <= maxInset &&
            w - last.right >= minInset &&
            w - last.right <= maxInset;
          return (
            centeredHome &&
            tabs.every((tab, i) => {
              const box = boxes[i];
              const prev = boxes[i - 1];
              if (box === undefined) return false;
              return (
                tab.querySelector("svg") !== null &&
                box.left >= -1 &&
                box.right <= w + 1 &&
                (prev === undefined || prev.left < box.left) &&
                box.bottom <= h &&
                box.bottom > h - 18 &&
                box.height >= 44 &&
                box.top >= button.bottom
              );
            })
          );
        },
        { w: width, h: height },
      );
      await expectNoHorizontalOverflow(page);
    }

    await page.setViewportSize({ width: 1280, height: 832 });
    await expect(page.getByText("Kde začít?", { exact: true })).toBeVisible();
    await page.waitForFunction(() => {
      const heading = document.querySelector('[role="heading"]')?.getBoundingClientRect();
      return (
        heading !== undefined && heading.left > 200 && heading.width > 600 && heading.right < 925
      );
    });
    await expectRailTransitions(page);

    await page.setViewportSize({ width: 820, height: 850 });
    await expectRailTransitions(page);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("tab", { name: "Domácnost" }).click();
    await expect(page.getByRole("tab", { name: "Domácnost", selected: true })).toBeVisible();
    await page.getByRole("tab", { name: "Nákup" }).click();
    await expect(page.getByRole("tab", { name: "Nákup", selected: true })).toBeVisible();
    await expect(
      page.getByTestId("section-pane"),
      "Section moved with reduced motion enabled",
    ).not.toHaveAttribute("data-entry");
    await page.emulateMedia({ reducedMotion: "no-preference" });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
    const addSheet = page.getByRole("dialog");
    await expect(addSheet.getByPlaceholder("Např. jogurt")).toBeVisible();
    await expect(addSheet.getByText("Jen pro tento nákup", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(addSheet).toBeHidden();

    await page.setViewportSize({ width: 965, height: 810 });
    await page.getByRole("button", { name: "Přidat položku", exact: true }).first().click();
    await expect(addSheet.getByPlaceholder("Např. jogurt")).toBeVisible();
    await addSheet
      .getByRole("button", { name: "Zavřít", exact: true })
      .filter({ has: page.locator("svg") })
      .click();
    await expect(addSheet).toBeHidden();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await expect(page.getByText("Vaše recepty", { exact: true })).toBeVisible();
    await expect(
      page.getByTestId("section-pane"),
      "Phone tabs must not use a rail transition",
    ).not.toHaveAttribute("data-entry");

    await page.reload();
    await expect(page.getByText("Vaše recepty", { exact: true })).toBeVisible();
  });

  test("keeps recipe detail and active shopping bottom CTAs clear of the larger home button", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedBramboraky({ recipePhoto: false, potatoPhoto: false });
    await household.seedShoppingItem({ item: "milk", name: "Mléko", amount: 1, unit: "l" });
    await page.goto(`${origin}/app/`);

    const expectCtaClearsHome = async (button: ReturnType<Page["getByRole"]>, height: number) => {
      await expect(button).toBeVisible();
      await expect(async () => {
        const cta = await requireBox(button, "bottom CTA");
        const home = await requireBox(page.getByRole("tab", { name: "Domů", exact: true }), "home");
        const tablist = await requireBox(page.getByRole("tablist"), "tablist");
        expect(home.y).toBeLessThanOrEqual(tablist.y - 8);
        expect(home.y).toBeGreaterThanOrEqual(cta.y + cta.height + 8);
        expect(home.y + home.height).toBeGreaterThan(height - 18);
        expect(home.y + home.height).toBeLessThanOrEqual(height);
      }).toPass();
    };

    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await page.getByText("Bramboráky", { exact: true }).click();
    const pickButton = page.getByRole("button", { name: "Vybrat Bramboráky", exact: true });
    await expectCtaClearsHome(pickButton, 844);

    await page.setViewportSize({ width: 320, height: 640 });
    await expectCtaClearsHome(pickButton, 640);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "Nákup" }).click();
    await expect(page.getByText("Mléko", { exact: true })).toBeVisible();
    const addButton = page.getByRole("button", { name: "Přidat položku", exact: true });
    await expectCtaClearsHome(addButton, 844);

    await page.setViewportSize({ width: 320, height: 640 });
    await expectCtaClearsHome(addButton, 640);
  });
});

test.describe("deep links into app routes", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("opens /app/add with keyboard ingredient lookup and dismisses to shopping tab", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.seedBramboraky({ recipePhoto: false, potatoPhoto: false });
    await page.goto(`${origin}/app/add`);

    const drawer = page.getByRole("dialog");
    const search = drawer.getByPlaceholder("Např. jogurt");
    await search.fill("bram");
    const suggestion = drawer.getByRole("option", { name: "Brambory", exact: true });
    await expect(suggestion).toBeVisible();

    await search.press("Escape");
    await expect(suggestion).toBeHidden();

    await search.press("ArrowDown");
    await expect(suggestion).toBeVisible();
    const optionId = await suggestion.getAttribute("id");
    expect(optionId).not.toBeNull();
    await expect(search).toHaveAttribute("aria-activedescendant", optionId ?? "");
    await expect(suggestion).toHaveAttribute("aria-selected", "true");

    await search.press("Enter");
    await expect(search).toHaveValue("Brambory");

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("tab", { name: "Nákup", selected: true })).toBeVisible();
    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await expect(page.getByRole("tab", { name: "Kuchařka", selected: true })).toBeVisible();
  });

  test("opens /app/restock directly on pantry tab", async ({ connectedPage: page, origin }) => {
    await page.goto(`${origin}/app/restock`);
    await expect(page.getByRole("tab", { name: "Spíž", selected: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Spíž", exact: true })).toBeVisible();
  });
});
