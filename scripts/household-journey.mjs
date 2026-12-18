import { createHash } from "node:crypto";
import * as Effect from "effect/Effect";
import { chromium } from "playwright";
import { startHarness } from "../apps/server/test/harness.ts";

const origin = Bun.argv[2];
if (!origin || new URL(origin).hostname !== "127.0.0.1")
  throw new Error("Expected disposable loopback deployment");
const seed = "shopper@example.invalid";
const household = await startHarness(seed);
const shopper = household.as(seed);
const browser = await chromium.launch();
const errors = [];
const potatoNeed = /Brambory.*2 ks/;
const potatoSlider = /Brambory/;
const finishButton = /^Dokončit/;
const householdUnits = /^Jednotky/;
const seasoningNeed = /Majoránka.*Podle chuti/;
const pieceOption = /^kus( |$)/;
const gramOption = /^gram( |$)/;
const pendingCount = /^Synchronizace, čeká/;
async function railJourney(page) {
  const pane = page.getByTestId("section-pane");
  await pane.evaluate((node) => {
    if (getComputedStyle(node).overflow !== "hidden") throw new Error("Unclipped rail content");
    const capture = () => {
      const view = node.querySelector('[data-testid="section-view"]');
      if (!view) return;
      const matrix = new DOMMatrix(getComputedStyle(view).transform);
      if (matrix.m42 !== 0) node.dataset.entry = String(Math.sign(matrix.m42));
      if (matrix.m41 !== 0) node.dataset.horizontal = "true";
    };
    new MutationObserver(capture).observe(node, {
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });
  });
  for (const [name, direction] of [
    ["Kuchařka", -1],
    ["Plán", 1],
    ["Domácnost", 1],
    ["Spíž", -1],
    ["Nákup", -1],
  ]) {
    await page.getByRole("tab", { name }).click();
    await page.getByRole("tab", { name, selected: true }).waitFor();
    await page.waitForFunction((sign) => {
      const node = document.querySelector('[data-testid="section-pane"]');
      return (
        node?.dataset.entry === String(sign) &&
        new DOMMatrix(
          getComputedStyle(node.querySelector('[data-testid="section-view"]')).transform,
        ).m42 === 0
      );
    }, direction);
    if (await pane.getAttribute("data-horizontal")) throw new Error("Rail moved sideways");
    await pane.evaluate((node) => node.removeAttribute("data-entry"));
  }
}

async function connect(page) {
  await page.route(`${origin}/api/**`, async (route) => {
    const req = route.request();
    const { pathname, search } = new URL(req.url());
    if (pathname === "/api/sync/events") return route.abort();
    const payload = req.postDataBuffer();
    const response = await Effect.runPromise(
      shopper.request(
        req.method(),
        pathname + search,
        payload === null
          ? undefined
          : {
              body: new Uint8Array(payload),
              accept: req.headers().accept,
              type: req.headers()["content-type"] ?? "application/json",
            },
      ),
    );
    await route.fulfill({
      status: response.status,
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get("content-type") ?? "application/json",
    });
  });
}
async function visit(path, width, height, hasTouch = false) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error));
  await connect(page);
  await page.goto(origin + path);
  return page;
}
function pushed(page, kind, text = "") {
  return page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/sync/push") &&
      response.ok() &&
      response.request().postData()?.includes(`"kind":"${kind}"`) === true &&
      response.request().postData()?.includes(text) === true,
  );
}
// Sync is transparent: no pending counts, offline banners or manual sync controls.
async function checkQuietSync(page) {
  for (const text of ["Synchronizovat", "Čeká na odeslání", "Bez připojení", "Offline"])
    if ((await page.getByText(text).count()) > 0) throw new Error(`Routine sync UI: ${text}`);
  if ((await page.getByLabel(pendingCount).count()) > 0)
    throw new Error("Routine sync UI: pending count");
}
async function checkWidth(page) {
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth))
    throw new Error("Horizontal overflow");
}
async function checkGenerateLabel(generate, expectedLines) {
  await generate.getByText("Vygenerovat obrázek", { exact: true }).evaluate((label, count) => {
    const button = label.closest('[role="button"]');
    const box = button.getBoundingClientRect();
    const style = getComputedStyle(button);
    const icon = button.querySelector("svg").getBoundingClientRect();
    const textBox = label.getBoundingClientRect();
    if (
      Math.abs(icon.left - box.left - Number.parseFloat(style.paddingLeft)) > 1 ||
      Math.abs(textBox.left - icon.right - 12) > 1 ||
      Math.abs(textBox.right - box.right + Number.parseFloat(style.paddingRight)) > 1
    )
      throw new Error("Generate label must fill the remaining width after the icon and 12px gap");
    const range = document.createRange();
    range.selectNodeContents(label);
    const lines = [range.getBoundingClientRect()];
    if (count === 2) {
      const text = label.firstChild;
      const space = text.textContent.indexOf(" ");
      range.setEnd(text, space);
      lines[0] = range.getBoundingClientRect();
      range.setStart(text, space + 1);
      range.setEnd(text, text.length);
      lines.push(range.getBoundingClientRect());
      if (lines[1].top < lines[0].bottom) throw new Error("Generate label did not wrap");
    }
    for (const line of lines) {
      if (
        Math.abs(line.left - textBox.left) > 1 ||
        line.right > textBox.right + 1 ||
        line.top < box.top ||
        line.bottom > box.bottom
      )
        throw new Error("Every Generate line must be left-aligned and visible");
    }
  }, expectedLines);
}

async function photoOptions(page) {
  const tile = page.getByRole("button", { name: "Přidat fotku receptu" });
  await tile.click();
  const drawer = page.getByRole("dialog");
  const take = drawer.getByRole("button", { name: "Vyfotit" });
  await take.waitFor();
  if (await drawer.getByRole("button", { name: "Zrušit" }).count())
    throw new Error("Initial photo options have a redundant cancel action");
  const generate = drawer.getByRole("button", { name: "Vygenerovat obrázek" });
  const size = page.viewportSize();
  await checkGenerateLabel(generate, 1);
  await page.setViewportSize({ width: 210, height: size.height });
  await checkGenerateLabel(generate, 2);
  await page.setViewportSize(size);
  await page.mouse.click(10, 12);
  await drawer.waitFor({ state: "hidden" });
  await tile.click();
  const chooser = page.waitForEvent("filechooser");
  await take.click();
  const camera = await chooser;
  if ((await camera.element().getAttribute("capture")) !== "environment")
    throw new Error("Take photo should request the rear camera");
  await camera.setFiles([]);
  await tile.click();
  await page.getByRole("button", { name: "Nahrát obrázek" }).waitFor();
  await page.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await drawer.getByText("Vygenerovat obrázek?", { exact: true }).waitFor();
  const instructions = drawer.getByRole("textbox", { name: "Další pokyny (volitelné)" });
  const copy = await drawer.textContent();
  if (copy !== "Vygenerovat obrázek?Další pokyny (volitelné)VygenerovatZrušit")
    throw new Error(`Unexpected image confirmation text: ${copy}`);
  await instructions.fill("Bez omáčky");
  await page.getByRole("button", { name: "Zrušit", exact: true }).click();
  await page.getByRole("button", { name: "Vygenerovat", exact: true }).waitFor({ state: "hidden" });
  await tile.click();
  await page.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await instructions.waitFor();
  if ((await instructions.inputValue()) !== "") throw new Error("Cancelled instructions persisted");
  await instructions.fill("  S čerstvou bazalkou  ");
  const unavailable = page.waitForResponse(
    (r) => r.url().endsWith("/api/photos/generate") && r.status() === 200,
  );
  await page.getByRole("button", { name: "Vygenerovat", exact: true }).click();
  const request = (await unavailable).request().postDataJSON();
  if (request.instructions !== "S čerstvou bazalkou") throw new Error("Missing image instructions");
  if (request.fallback !== "gemini")
    throw new Error("A confirmed generation should allow the Google Gemini fallback");
  await page.getByText("Vytváření obrázků teď není dostupné.").waitFor();
  await page.route(
    `${origin}/api/photos/generate`,
    (route) => route.fulfill({ status: 402, json: { error: "generation-quota" } }),
    { times: 1 },
  );
  await tile.click();
  await drawer.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await drawer.getByRole("button", { name: "Vygenerovat", exact: true }).click();
  await drawer.waitFor({ state: "hidden" });
  await page.getByText("Pro vytváření obrázků chybí kredit nebo placený přístup.").waitFor();
  await streamRecipeImage(page, tile);
  await checkWidth(page);
}

async function streamRecipeImage(page, tile) {
  const jpeg = await page.evaluate(
    () => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1],
  );
  const pending = Promise.withResolvers();
  await page.route(
    `${origin}/api/photos/generate`,
    async (route) => {
      await pending.promise;
      await route.fulfill({
        contentType: "application/x-ndjson",
        body: `{"type":"preview","image":"${jpeg}"}\n{"type":"complete","image":"${jpeg}"}\n`,
      });
    },
    { times: 1 },
  );
  await tile.click();
  await page.getByRole("button", { name: "Vygenerovat obrázek" }).click();
  await page.getByRole("button", { name: "Vygenerovat", exact: true }).click();
  try {
    const generating = page.getByRole("button", { name: "Vytvářím obrázek…" });
    await generating.getByText("Vytvářím obrázek…").waitFor();
    await generating.locator("svg").waitFor();
    if (await page.getByText("Přestat čekat").count()) throw new Error("Unexpected stop action");
  } finally {
    pending.resolve();
  }
  await page.getByRole("button", { name: "Změnit fotku receptu" }).waitFor();
}

async function potatoPhoto(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Přidat fotku: Brambory").click();
  await button("Vyfotit").waitFor();
  await button("Nahrát obrázek").waitFor();
  await button("Vygenerovat obrázek").click();
  const jpeg = await page.screenshot({ type: "jpeg" });
  await page.route(
    `${origin}/api/photos/generate`,
    (route) => route.fulfill({ contentType: "image/jpeg", body: jpeg }),
    { times: 1 },
  );
  const sent = page.waitForRequest(`${origin}/api/photos/generate`);
  await button("Vygenerovat").click();
  const body = (await sent).postDataJSON();
  if (body.subject !== "ingredient" || body.name !== "Brambory" || body.ingredients.length !== 0)
    throw new Error("An ingredient image should use only the selected item's name");
  if (Object.keys(body).length !== 5 || body.fallback !== "gemini")
    throw new Error("An ingredient image should add only the Google Gemini fallback");
  await button("Změnit fotku: Brambory").waitFor();
  await checkWidth(page);
}

// Simulate the layout viewport shrinking while the last ingredient has focus.
async function checkKeyboardResize(page, unit) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: 440 });
  const save = page.getByRole("button", { name: "Uložit recept" });
  if (await save.isVisible()) throw new Error("An existing recipe should autosave");
  await page.waitForFunction(
    (input) => {
      const field = input.getBoundingClientRect();
      return (
        document.activeElement === input && field.top >= 0 && field.bottom <= window.innerHeight
      );
    },
    await unit.elementHandle(),
    { timeout: 3000 },
  );
  await page.setViewportSize(size);
}

async function checkRecipeHero(page, media) {
  const hero = page.getByTestId("recipe-hero");
  await hero.locator(media).waitFor();
  const header = await page
    .getByRole("button", { name: "Upravit", exact: true })
    .locator("../..")
    .boundingBox();
  const box = await hero.boundingBox();
  if (
    !(header && box) ||
    Math.abs(box.width - header.width) > 1 ||
    box.height < 120 ||
    box.y < header.y + header.height
  )
    throw new Error("Recipe hero must fill the content width below the header");
  if (await page.getByText("Suroviny pro 1×").isVisible())
    throw new Error("Recipe repeats the default batch size");
}

async function editIngredient(page) {
  const sheet = page.getByRole("dialog");
  const amount = sheet.getByLabel("Množství", { exact: true });
  const name = sheet.getByRole("combobox", { name: "Surovina", exact: true });
  const save = sheet.getByRole("button", { name: "Uložit", exact: true });
  await page.getByRole("button", { name: "Upravit surovinu: Vejce" }).click();
  await name.waitFor();
  if ((await name.inputValue()) !== "Vejce")
    throw new Error("Photo tap edited the wrong ingredient");
  if (await sheet.getByRole("button", { name: "Přidat fotku: Vejce" }).count())
    throw new Error("Existing ingredient has a photo editor");
  await name.fill("");
  if (await save.count()) throw new Error("An existing ingredient should autosave");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.getByText("Vejce", { exact: true }).waitFor();
  const potato = page.getByText("Brambory", { exact: true });
  for (const [before, after] of [
    ["4", "5"],
    ["5", "4"],
  ]) {
    await potato.click();
    await amount.waitFor();
    if ((await amount.inputValue()) !== before || (await name.inputValue()) !== "Brambory")
      throw new Error("Ingredient draft failed to reload");
    await amount.fill(after);
    const taste = sheet.getByRole("checkbox", { name: "Podle chuti" });
    await taste.click();
    await amount.waitFor({ state: "hidden" });
    await taste.click();
    if ((await amount.inputValue()) !== after) throw new Error("Lost draft quantity");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await page.getByText(after + " ks", { exact: true }).waitFor();
  }
}

async function editRecipe(page) {
  await checkRecipeHero(page, 'img[alt="Fotka receptu"]');
  const edit = page.getByRole("button", { name: "Upravit", exact: true });
  await edit.locator("svg").waitFor();
  const button = await edit.boundingBox();
  const title = await page.getByRole("heading", { name: "Bramboráky" }).boundingBox();
  if (
    !(button && title) ||
    button.x < title.x + title.width - 1 ||
    Math.abs(button.y + button.height / 2 - title.y - title.height / 2) > 2 ||
    Math.abs(title.x + title.width / 2 - page.viewportSize().width / 2) > 2
  )
    throw new Error("Recipe edit icon must be right of the centered title");
  await edit.click();
}

async function checkBowl(surface) {
  const box = await surface.boundingBox();
  const bowl = await surface.locator("svg").boundingBox();
  if (
    !(box && bowl) ||
    Math.abs(bowl.x + bowl.width / 2 - box.x - box.width / 2) > 1 ||
    Math.abs(bowl.y + bowl.height / 2 - box.y - box.height / 2) > 1 ||
    (await surface.textContent())?.trim()
  )
    throw new Error("An empty dish must have a centered bowl without a caption");
}

async function checkIngredientsSlide(page, open) {
  await page.evaluate(() => {
    globalThis.ingredientsSlide = { minY: 0, clipped: false };
    const sample = () => {
      const node = document.querySelector('[data-testid="recipe-ingredients"]');
      if (node) {
        const y = new DOMMatrix(getComputedStyle(node).transform).m42;
        if (y < globalThis.ingredientsSlide.minY) globalThis.ingredientsSlide.minY = y;
        if (node.parentElement && getComputedStyle(node.parentElement).overflow === "hidden")
          globalThis.ingredientsSlide.clipped = true;
      }
      if (!node || new DOMMatrix(getComputedStyle(node).transform).m42 !== 0)
        requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await open();
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-testid="recipe-ingredients"]');
    return (
      node &&
      Number(getComputedStyle(node).opacity) === 1 &&
      new DOMMatrix(getComputedStyle(node).transform).m42 === 0 &&
      node.parentElement &&
      getComputedStyle(node.parentElement).overflow !== "hidden"
    );
  });
  const slide = await page.evaluate(() => globalThis.ingredientsSlide);
  if (!(slide.minY < -5 && slide.clipped))
    throw new Error(
      `Ingredients must slide down from behind the hero image: ${JSON.stringify(slide)}`,
    );
}

async function checkRecipeReturn(page, card) {
  const photo = page.getByTestId("recipe-flight-photo");
  await photo.waitFor({ state: "detached" });
  await page.getByRole("link", { name: "Zpět" }).click();
  // Observe the moving photo itself, before the static card replaces it.
  await page.waitForFunction((target) => {
    const box = document
      .querySelector('[data-testid="recipe-flight-photo"]')
      ?.getBoundingClientRect();
    return (
      box && ["x", "y", "width", "height"].every((key) => Math.abs(box[key] - target[key]) < 3)
    );
  }, card);
  await photo.waitFor({ state: "detached" });
}

async function checkTitleHandoff(page, name) {
  const title = page.getByRole("link", { name, exact: true });
  const back = page.getByRole("link", { name: "Zpět" });
  const flight = page.getByTestId("recipe-flight-heading");
  const heading = page.getByRole("heading", { name, exact: true });
  await title.waitFor();
  await page.evaluate(() => {
    // Normalize the line boxes so translation and scale never affect the comparison.
    globalThis.titleLines = (node) => {
      const box = node.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects(), (line) => [
        (line.left - box.left) / box.width,
        line.width / box.width,
      ]);
    };
  });
  const capture = async (control) => {
    await page.evaluate(() => {
      globalThis.framesOfTitle = [];
      const sample = () => {
        const layer = document.querySelector('[data-testid="recipe-flight-heading"]');
        if (layer && Number(getComputedStyle(layer).opacity) === 1)
          globalThis.framesOfTitle.push(globalThis.titleLines(layer.firstElementChild));
        if (layer || globalThis.framesOfTitle.length === 0) requestAnimationFrame(sample);
      };
      sample();
    });
    await control.click();
    await page.waitForFunction(() => globalThis.framesOfTitle.length > 0);
    await flight.waitFor({ state: "detached" });
    return page.evaluate(() => globalThis.framesOfTitle);
  };
  const open = await capture(title);
  const expected = await heading.evaluate((node) => globalThis.titleLines(node));
  const close = await capture(back);
  for (const lines of [open.at(-1), close[0]]) {
    if (
      expected.length === 0 ||
      lines.length !== expected.length ||
      lines.some((line, i) => line.some((value, j) => Math.abs(value - expected[i][j]) > 0.005))
    )
      throw new Error(
        `Recipe title changed wrapping or alignment: ${name} ${JSON.stringify({ expected, lines })}`,
      );
  }
}

async function checkTitleWrapping(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["Svíčková na smetaně", "Pečené kuřecí stehno s bramborovou kaší"]) {
    await page.getByRole("button", { name: "+ Nový recept" }).click();
    await page.getByLabel("Název jídla", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Uložit recept" }).click();
    await checkTitleHandoff(page, name);
  }
  await page.setViewportSize({ width: 320, height: 640 });
}

async function checkAboveCounter(page, dish, mark) {
  const button = page.getByRole("button", { name: `Zvýšit ${dish}`, exact: true });
  const control = await button.boundingBox();
  const indicator = await mark.boundingBox();
  if (!(control && indicator) || indicator.y + indicator.height > control.y)
    throw new Error(`Photo indicator must be visible above the counter for ${dish}`);
}

async function checkPlannedFlight(page, placeholder) {
  const bowl = await placeholder.locator("svg").boundingBox();
  const cover = await placeholder.boundingBox();
  if (!(bowl && cover)) throw new Error("Missing planned dish");
  await page.evaluate(() => {
    globalThis.firstBowl = undefined;
    const sample = () => {
      const mark = document.querySelector('[data-testid="recipe-flight-photo"] svg');
      if (mark) globalThis.firstBowl = mark.getBoundingClientRect().toJSON();
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.getByRole("link", { name: "Rizoto", exact: true }).click();
  await page.waitForFunction(() => globalThis.firstBowl !== undefined);
  const first = await page.evaluate(() => globalThis.firstBowl);
  if (["x", "y", "width", "height"].some((key) => Math.abs(first[key] - bowl[key]) > 1))
    throw new Error("Planned bowl jumped at the start of the recipe transition");
  await checkRecipeReturn(page, cover);
}

async function checkPlannedIndicators(page, placeholder) {
  await page.getByRole("button", { name: "Přidat Rizoto do plánu" }).click();
  await checkAboveCounter(page, "Rizoto", placeholder.locator("svg"));
  await checkPlannedFlight(page, placeholder);
  await page.getByRole("button", { name: "Odebrat Rizoto", exact: true }).click();
  await page.getByRole("button", { name: "Přidat Rizoto do plánu" }).waitFor();

  const fresh = await browser.newPage({ viewport: { width: 320, height: 640 } });
  try {
    fresh.on("pageerror", (error) => errors.push(error));
    await connect(fresh);
    await fresh.route("**/api/photos/**", (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      // Leave the download pending until this page closes.
    });
    await fresh.goto(`${origin}/app/`);
    await fresh.getByRole("tab", { name: "Kuchařka" }).click();
    const card = fresh.getByRole("link", { name: "Bramboráky", exact: true });
    const dots = card.getByLabel("Načítám fotku…", { exact: true }).locator(":scope > div");
    await checkAboveCounter(fresh, "Bramboráky", dots);
  } finally {
    await fresh.close();
  }
}

async function checkCookbook(page) {
  await page.getByRole("button", { name: "+ Nový recept" }).click();
  await page.getByLabel("Název jídla", { exact: true }).fill("Rizoto");
  await page.getByRole("button", { name: "Uložit recept" }).click();
  const second = page.getByRole("link", { name: "Rizoto", exact: true });
  const placeholder = page.getByRole("button", { name: "Otevřít recept: Rizoto" });
  await placeholder.waitFor();
  const first = page.getByRole("link", { name: "Bramboráky", exact: true });
  const a = await first.locator('img[alt="Fotka receptu"]').locator("..").boundingBox();
  const b = await placeholder.boundingBox();
  if (!(a && b) || Math.abs(a.y - b.y) > 1 || a.x + a.width > b.x)
    throw new Error("Recipe cards must share a row without overlapping");
  const firstTitle = await first.getByText("Bramboráky", { exact: true }).boundingBox();
  const secondTitle = await second.boundingBox();
  if (
    !(firstTitle && secondTitle) ||
    firstTitle.y + firstTitle.height > a.y ||
    secondTitle.y + secondTitle.height > b.y
  )
    throw new Error("Recipe titles must sit above both photos and placeholders");
  await checkBowl(placeholder);
  await checkPlannedIndicators(page, placeholder);
  await checkIngredientsSlide(page, () => placeholder.click());
  await page.getByRole("heading", { name: "Rizoto", exact: true }).waitFor();
  if (await page.getByRole("dialog").isVisible()) throw new Error("Tap opened photo choices");
  await checkBowl(page.getByTestId("recipe-hero"));
  await checkRecipeHero(page, "svg");
  await checkRecipeReturn(page, b);
  await addByHolding(page, placeholder);
  await second.locator('img[alt="Fotka receptu"]').waitFor();
}

async function addByHolding(page, placeholder) {
  await placeholder.click({ delay: 750 });
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Vyfotit" }).waitFor();
  await sheet.getByRole("button", { name: "Vygenerovat obrázek" }).waitFor();
  const chooser = page.waitForEvent("filechooser");
  await sheet.getByRole("button", { name: "Nahrát obrázek" }).click();
  await (await chooser).setFiles({
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: await page.screenshot({ type: "jpeg" }),
  });
}

async function checkPlanControls(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const kitchen = button("Zkontrolovat kuchyni");
  if (!(await kitchen.isDisabled())) throw new Error("Empty plan enabled kitchen check");
  await button("Přidat Bramboráky do plánu").click();
  const amount = (size) => button(`Množství Bramboráky, ${size}×`);
  await amount(1).waitFor();
  const plus = button("Zvýšit Bramboráky");
  const card = page.getByRole("link", { name: "Bramboráky", exact: true });
  const image = card.locator('img[alt="Fotka receptu"]');
  await image.waitFor();
  const cover = await image.locator("..").boundingBox();
  const step = await plus.boundingBox();
  if (!(cover && step) || cover.width < 130 || cover.height < 75)
    throw new Error("Recipe photo must fill the card");
  const right = cover.x + cover.width - (step.x + step.width);
  const bottom = cover.y + cover.height - (step.y + step.height);
  if (Math.abs(right - 8) > 1 || Math.abs(bottom - 8) > 1)
    throw new Error(`Expected inset quantity plus, got right ${right}, bottom ${bottom}`);
  await plus.click();
  await amount(2).waitFor();
  await plus.click();
  await amount(3).waitFor();
  if (!(await plus.isDisabled())) throw new Error("Expected a single batch capped at 3×");
  await page.setViewportSize({ width: 320, height: 640 });
  await checkCookbook(page);
  await checkTitleWrapping(page);
  await button("V plánu (1)").click();
  await page.getByRole("link", { name: "Rizoto" }).waitFor({ state: "hidden" });
  await amount(3).click();
  await checkWidth(page);
  await button("½×").click();
  await amount("½").waitFor();
  await checkWidth(page);
  await page.getByRole("tab", { name: "Plán", exact: true }).click();
  await page.getByText("Na příští nákup", { exact: true }).waitFor();
  await page.getByText("Bramboráky", { exact: true }).waitFor();
  await page.getByText("½×", { exact: true }).waitFor();
  await page.getByRole("tab", { name: "Kuchařka" }).click();
  await kitchen.click();
  await page.getByRole("heading", { name: "Co doma chybí?" }).waitFor();
  await page.getByRole("button", { name: potatoNeed }).click();
  const stock = page.getByRole("slider", { name: potatoSlider });
  await stock.click();
  await page.getByText("Dokoupit", { exact: true }).waitFor();
  await page.getByText("1 ks", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: seasoningNeed }).click();
  if ((await page.getByRole("slider").count()) !== 1)
    throw new Error("To taste must not add a quantity slider");
  await checkWidth(page);
  await page.getByRole("link", { name: "Zpět" }).click();
  await amount("½").waitFor();
}

async function createIngredient(page, name) {
  const field = page.getByRole("combobox", { name: "Surovina", exact: true }).last();
  const amount = page.getByLabel("Množství", { exact: true }).last();
  const gap = async () =>
    page.evaluate(
      ([a, b]) => a.getBoundingClientRect().y - b.getBoundingClientRect().y,
      [await amount.elementHandle(), await field.elementHandle()],
    );
  const before = await gap();
  await field.fill(name);
  const create = page.getByRole("option", { name: `+ Nová surovina „${name}“` });
  await create.waitFor();
  const after = await gap();
  if (Math.abs(after - before) > 1)
    throw new Error(`Suggestions moved the amount field from ${before} to ${after}`);
  await create.tap();
  const sheet = page.getByRole("dialog");
  const title = sheet.getByLabel("Název", { exact: true });
  if ((await title.inputValue()) !== name) throw new Error("Lost ingredient search term");
  if (name === "Brambory") {
    await sheet.getByLabel("Úchyt panelu").waitFor();
    const phone = page.viewportSize();
    await page.setViewportSize({ width: 820, height: 850 });
    await sheet
      .getByRole("button", { name: "Zavřít", exact: true })
      .filter({ has: page.locator("svg") })
      .waitFor();
    const box = await title.boundingBox();
    if (box.x < 100 || box.x + box.width > 720)
      throw new Error("Ingredient dialog did not center on unfold");
    await page.setViewportSize(phone);
    await sheet.getByLabel("Úchyt panelu").waitFor();
    await potatoPhoto(page);
    await sheet.getByLabel("Velikost", { exact: true }).fill("2");
    await sheet.getByRole("combobox", { name: "Jednotka", exact: true }).fill("ks");
    await sheet.getByRole("option", { name: pieceOption }).first().click();
    await sheet.getByRole("button", { name: "+ Přidat balení" }).click();
  }
  await sheet.getByRole("button", { name: "Přidat surovinu", exact: true }).click();
  await sheet.waitFor({ state: "hidden" });
}

async function checkIngredientLayout(page) {
  const original = page.viewportSize();
  for (const width of [320, 965]) {
    await page.setViewportSize({ width, height: 810 });
    await page.waitForFunction((wide) => {
      const box = (label) =>
        document.querySelector(`[aria-label="${label}"]`)?.getBoundingClientRect();
      const photo = document
        .querySelector('[data-testid="ingredient-preview"]')
        ?.getBoundingClientRect();
      const name = box("Surovina");
      const amount = box("Množství");
      const unit = box("Jednotka");
      const taste = box("Podle chuti");
      if (!(photo && name && amount && unit && taste)) return false;
      return (
        photo.right <= name.left &&
        photo.right <= amount.left &&
        photo.top <= name.top + 1 &&
        photo.bottom >= amount.bottom - 1 &&
        amount.right <= unit.left &&
        (wide ? taste.left >= unit.right && taste.top < unit.bottom : taste.top >= unit.bottom)
      );
    }, width === 965);
    await checkWidth(page);
  }
  await page.setViewportSize(original);
  if ((await page.getByLabel("Surovina", { exact: true }).inputValue()) !== "Brambory")
    throw new Error("Folding lost the ingredient draft");
}

async function planRecipe(page) {
  await page.getByRole("button", { name: "Přidat recept", exact: true }).click();
  const heading = await page.getByRole("heading", { name: "Nový recept" }).boundingBox();
  const back = await page.getByRole("link", { name: "Zpět" }).boundingBox();
  if (
    !(heading && back) ||
    Math.abs(heading.x + heading.width / 2 - page.viewportSize().width / 2) > 2 ||
    Math.abs(heading.y + heading.height / 2 - back.y - back.height / 2) > 2 ||
    back.x + back.width > heading.x + 1
  )
    throw new Error("Recipe title and back link must share a centered header");
  await page.getByLabel("Název jídla", { exact: true }).fill("Bramboráky");
  await photoOptions(page);
  await createIngredient(page, "Brambory");
  await checkIngredientLayout(page);
  const staged = new Set();
  for (const name of ["Mouka", "Vejce", "Mouka", "Česnek", "Majoránka"]) {
    await page.getByRole("button", { name: "+ Další surovina" }).click();
    const fields = page.getByRole("combobox", { name: "Surovina", exact: true });
    if (staged.has(name)) {
      await fields.last().fill(name);
      await page.getByRole("option", { name: `${name} Nová` }).tap();
    } else {
      await createIngredient(page, name);
      staged.add(name);
    }
  }
  await page.getByRole("checkbox", { name: "Podle chuti" }).last().click();
  await page.getByLabel("Množství", { exact: true }).first().fill("4");
  await page.getByRole("combobox", { name: "Jednotka", exact: true }).first().fill("ks");
  await page.getByRole("option", { name: pieceOption }).first().click();
  const saved = pushed(page, "recipe", "itemPhoto");
  const uploads = new Set();
  page.on("response", (response) => {
    if (response.request().method() === "PUT" && response.ok())
      uploads.add(new URL(response.url()).pathname);
  });
  await page.getByRole("button", { name: "Uložit recept" }).click();
  const operations = (await saved).request().postDataJSON().operations;
  const recipe = operations.find((op) => op.kind === "recipe");
  const flour = recipe.ingredients.filter((line) => line.name === "Mouka");
  if (flour.length !== 2 || flour[0].item !== flour[1].item)
    throw new Error("Repeated flour rows must use the same staged ingredient");
  const spice = recipe.ingredients.find((line) => line.name === "Majoránka");
  if (spice?.toTaste !== true || spice.amount !== null || spice.unit !== "")
    throw new Error("Seasoning to taste must save without a quantity");
  const potatoLine = recipe.ingredients.find((line) => line.name === "Brambory");
  if (
    potatoLine.commonPacks?.[0]?.amount !== 2 ||
    potatoLine.commonPacks[0].unit !== potatoLine.unit
  )
    throw new Error("Lost common pack size");
  const potatoId = potatoLine.itemPhoto;
  if (!(potatoId && recipe.photo) || potatoId === recipe.photo)
    throw new Error("Dish and ingredient need distinct photos");
  await Promise.all(
    [potatoId, recipe.photo].map(async (id) => {
      const url = `/api/photos/${id}`;
      if (!uploads.has(url))
        await page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === url &&
            response.request().method() === "PUT" &&
            response.ok(),
        );
    }),
  );
  const title = page.getByText("Bramboráky", { exact: true });
  await checkPlanControls(page);
  await title.click();
  await ingredientActions(page);
  await editIngredient(page);
  await addByHolding(page, page.getByRole("button", { name: "Upravit surovinu: Vejce" }));
  await page.getByLabel("Fotka: Vejce", { exact: true }).waitFor();
  await editRecipe(page);
  await page.getByRole("button", { name: "Změnit fotku receptu" }).waitFor();
  if (await page.getByRole("button", { name: "Změnit fotku: Brambory" }).count())
    throw new Error("The recipe editor must not change a household item's photo");
  await page.getByRole("button", { name: "+ Další surovina" }).click();
  const names = page.getByRole("combobox", { name: "Surovina", exact: true });
  const field = names.last();
  const amount = page.getByLabel("Množství", { exact: true }).last();
  const unit = page.getByRole("combobox", { name: "Jednotka", exact: true }).last();
  await amount.fill("500");
  await unit.fill("g");
  await checkKeyboardResize(page, unit);
  await field.click();
  const potato = page.getByRole("option", { name: "Brambory", exact: true });
  await potato.waitFor();
  await field.fill("bram");
  await potato.hover();
  await page.mouse.down();
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await amount.focus();
  await potato.waitFor({ state: "hidden" });
  await field.tap();
  await potato.tap();
  if ((await field.inputValue()) !== "Brambory") throw new Error("Ingredient lookup failed");
  await potato.waitFor({ state: "hidden" });
  if ((await amount.inputValue()) !== "500" || (await unit.inputValue()) !== "g")
    throw new Error("Selecting an ingredient changed the quantity");
  const edited = pushed(page, "recipe", "Kmín");
  await createIngredient(page, "Kmín");
  if ((await names.first().inputValue()) !== "Brambory" || (await field.inputValue()) !== "Kmín")
    throw new Error("Ingredient selection changed the wrong row");
  await edited;
  return potatoId;
}
async function emptyTabPositions(page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const positions = [];
  for (const [name, message] of [
    ["Kuchařka", "Zatím žádné recepty"],
    ["Plán", "Zatím žádná jídla v plánu"],
    ["Spíž", "Zatím žádné návrhy"],
    ["Nákup", "Nákupní seznam je prázdný"],
  ]) {
    await page.getByRole("tab", { name, exact: true }).click();
    const state = page.getByTestId("empty-state").filter({ hasText: message });
    await state.waitFor();
    const icon = await state.locator("svg").boundingBox();
    const text = await state.getByText(message, { exact: true }).boundingBox();
    if (!(icon && text)) throw new Error("Missing empty state");
    positions.push([icon.x, icon.y, text.x + text.width / 2, text.y].map(Math.round));
  }
  if (new Set(positions.map(String)).size !== 1)
    throw new Error("Empty states shifted between tabs: " + JSON.stringify(positions));
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

async function emptyHistory() {
  const page = await visit("/app/history", 390, 844);
  const message = page.getByText("Zatím tu nejsou žádné nákupy.", { exact: true });
  await message.waitFor();
  const field = await page.getByPlaceholder("Hledat v nákupech").boundingBox();
  const text = await message.boundingBox();
  if (!(field && text) || text.y - field.y - field.height > 32)
    throw new Error("Empty history message separated from search field");
  await page.close();
}

async function emptyShopping() {
  const page = await visit("/app/", 390, 844, true);
  await page.getByText("Kde začít?", { exact: true }).waitFor();
  await page.getByText("Přidat první recept", { exact: true }).waitFor();
  await checkWidth(page);
  await page.getByRole("tab", { name: "Nákup", exact: true }).click();
  const title = page.getByText("První nákup", { exact: true });
  await title.waitFor();
  await emptyTabPositions(page);
  await page.getByText("Přidat první recept", { exact: true }).waitFor();
  await page.getByText("Doplnit zásoby", { exact: true }).waitFor();
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [430, 932],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(
      ([w, h]) => {
        const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
        const button = document
          .querySelector('[aria-label="Přidat položku"]')
          ?.getBoundingClientRect();
        const heading = document.querySelector('[role="heading"]')?.getBoundingClientRect();
        if (
          !(button && heading) ||
          heading.height < 24 ||
          heading.top < 40 ||
          heading.bottom > button.top ||
          button.height < 44 ||
          button.bottom < h - 95 ||
          tabs.length !== 5
        )
          return false;
        const tablist = document.querySelector('[role="tablist"]')?.getBoundingClientRect();
        const boxes = tabs.map((tab) => tab.getBoundingClientRect());
        const center = boxes[2];
        const edge = boxes[0];
        if (!(tablist && center && edge)) return false;
        const centeredHome =
          Math.abs(center.left + center.width / 2 - w / 2) < 8 &&
          center.top <= tablist.top - 8 &&
          center.top < edge.top;
        return (
          centeredHome &&
          tabs.every((tab, i) => {
            const box = boxes[i];
            const prev = boxes[i - 1];
            return (
              tab.querySelector("svg") &&
              box.left >= -1 &&
              box.right <= w + 1 &&
              (prev === undefined || prev.left < box.left) &&
              box.bottom <= h &&
              box.bottom > (i === 2 ? h - 36 : h - 18) &&
              box.height >= 44 &&
              (i === 2 || box.top >= button.bottom)
            );
          })
        );
      },
      [width, height],
    );
    await checkWidth(page);
  }
  await page.setViewportSize({ width: 1280, height: 832 });
  await page.getByText("Kde začít?", { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const heading = document.querySelector('[role="heading"]')?.getBoundingClientRect();
    return heading && heading.left > 200 && heading.width > 600 && heading.right < 925;
  });
  await railJourney(page);
  await page.setViewportSize({ width: 820, height: 850 });
  await railJourney(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("tab", { name: "Domácnost" }).click();
  await page.getByRole("tab", { name: "Domácnost", selected: true }).waitFor();
  await page.getByRole("tab", { name: "Nákup" }).click();
  await page.getByRole("tab", { name: "Nákup", selected: true }).waitFor();
  if (await page.getByTestId("section-pane").getAttribute("data-entry")) {
    throw new Error("Section moved with reduced motion enabled");
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
  const addSheet = page.getByRole("dialog");
  await addSheet.getByPlaceholder("Např. jogurt").waitFor();
  await addSheet.getByText("Jen pro tento nákup", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await addSheet.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 965, height: 810 });
  await page.getByRole("button", { name: "Přidat položku", exact: true }).first().click();
  await addSheet.getByPlaceholder("Např. jogurt").waitFor();
  await addSheet
    .getByRole("button", { name: "Zavřít", exact: true })
    .filter({ has: page.locator("svg") })
    .click();
  await addSheet.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Kuchařka" }).click();
  await page.getByText("Vaše recepty", { exact: true }).waitFor();
  if (await page.getByTestId("section-pane").getAttribute("data-entry")) {
    throw new Error("Phone tabs used a rail transition");
  }
  await page.reload();
  await page.getByText("Vaše recepty", { exact: true }).waitFor();
  const potatoId = await planRecipe(page);
  await page.close();
  const linked = await visit("/app/add", 390, 844);
  const drawer = linked.getByRole("dialog");
  const search = drawer.getByPlaceholder("Např. jogurt");
  await search.fill("bram");
  const suggestion = drawer.getByRole("option", { name: "Brambory", exact: true });
  await suggestion.waitFor();
  await search.press("Escape");
  await suggestion.waitFor({ state: "hidden" });
  await search.press("ArrowDown");
  await suggestion.waitFor();
  if (
    (await search.getAttribute("aria-activedescendant")) !==
      (await suggestion.getAttribute("id")) ||
    (await suggestion.getAttribute("aria-selected")) !== "true"
  )
    throw new Error("Shopping lookup did not expose its keyboard selection");
  await search.press("Enter");
  if ((await search.inputValue()) !== "Brambory") throw new Error("Shopping lookup failed");
  await linked.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  await linked.getByRole("tab", { name: "Nákup", selected: true }).waitFor();
  await linked.getByRole("tab", { name: "Kuchařka" }).click();
  await linked.getByRole("tab", { name: "Kuchařka", selected: true }).waitFor();
  await linked.close();
  const direct = await visit("/app/restock", 390, 844);
  await direct.getByRole("tab", { name: "Spíž", selected: true }).waitFor();
  await direct.getByText("Doplnit zásoby", { exact: true }).waitFor();
  await direct.close();
  return potatoId;
}
async function landing() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const requests = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await connect(page);
  await page.goto(origin);
  await page.getByText("Stojíme při Ukrajině", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Jeden nákup pro celou domácnost." }).waitFor();
  await checkWidth(page);
  if (requests.some((path) => path.startsWith("/api/")))
    throw new Error("The landing page requested household or release data");
  await page.getByRole("link", { name: "Otevřít aplikaci" }).click();
  await page.waitForURL(`${origin}/app`);
  await page.getByRole("tab", { name: "Nákup" }).waitFor();
  await page.close();
}
async function ukrainianFirstVisit() {
  const page = await browser.newPage({
    viewport: { width: 320, height: 740 },
    extraHTTPHeaders: { "Accept-Language": "uk-UA, cs;q=0.2" },
  });
  page.on("pageerror", (error) => errors.push(error));
  page.setDefaultTimeout(15000);
  await connect(page);
  await page.goto(`${origin}/app/`);
  await page.getByText("З чого почати?", { exact: true }).waitFor();
  await checkWidth(page);
  await page.getByRole("tab", { name: "Покупки", exact: true }).click();
  await page.getByText("Перша покупка", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Додати товар", exact: true }).waitFor();
  await checkWidth(page);
  for (const [tab, title] of [
    ["Рецепти", "Ваші рецепти"],
    ["Комора", "Поповнити запаси"],
    ["План", "План страв"],
  ]) {
    await page.getByRole("tab", { name: tab }).click();
    await page.getByText(title, { exact: true }).waitFor();
    await checkWidth(page);
  }
  await page.close();
}

async function languages() {
  const page = await browser.newPage({
    viewport: { width: 320, height: 740 },
    extraHTTPHeaders: { "Accept-Language": "en, cs;q=0.4, uk-UA;q=0.8" },
  });
  page.on("pageerror", (error) => errors.push(error));
  page.setDefaultTimeout(15000);
  await connect(page);
  const response = await page.goto(origin);
  const headers = response.headers();
  if (headers["content-language"] !== "uk" || headers.vary !== "Accept-Language, Cookie")
    throw new Error("Missing language negotiation headers");
  await page.getByRole("heading", { name: "Один список для всієї родини." }).waitFor();
  await page.getByText("Ми з Україною", { exact: true }).waitFor();
  await checkWidth(page);
  await page.getByRole("button", { name: "Čeština" }).click();
  await page.getByRole("link", { name: "Otevřít aplikaci" }).click();
  await page.getByRole("tab", { name: "Nákup" }).waitFor();
  await page.goto(`${origin}/app/`);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.goto(`${origin}/app/household`);
  await page.getByRole("radio", { name: "Українська" }).click();
  await page.getByRole("tab", { name: "Покупки" }).click();
  await page.getByText("Молоко", { exact: true }).first().waitFor();
  await checkWidth(page);
  await page.unrouteAll({ behavior: "wait" });
  await page.context().setOffline(true);
  await page.reload();
  await page.getByRole("tab", { name: "Покупки", selected: true }).waitFor();
  await page.getByText("Молоко", { exact: true }).first().waitFor();
  await page
    .locator('html[lang="uk"] link[rel="manifest"][href="/app/uk.webmanifest"]')
    .waitFor({ state: "attached" });
  await page.context().setOffline(false);
  await connect(page);
  await page.setExtraHTTPHeaders({ "Accept-Language": "cs" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${origin}/?desktop=1`);
  await page.getByRole("button", { name: "Головна", exact: true }).waitFor();
  await page.getByPlaceholder("Що потрібно?").waitFor();
  await page.getByLabel("Купити Молоко", { exact: true }).waitFor();
  await checkWidth(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await checkWidth(page);
  await page.close();
}
async function checkIngredientChoices(page) {
  const visible = await page.getByRole("option").evaluateAll(
    (nodes) =>
      nodes.every((node, index) => {
        // Five fit at once. A staged item can add a sixth result in the scrollable list.
        if (index >= 5) node.scrollIntoView({ block: "nearest" });
        const box = node.getBoundingClientRect();
        return [box.top + 2, box.bottom - 2].every((y) =>
          node.contains(document.elementFromPoint(box.x + box.width / 2, y)),
        );
      }) && nodes.length >= 5,
  );
  if (!visible) throw new Error("Recipe dialog clipped the ingredient choices");
}
async function desktopPhoto(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  // Headless Chromium has no capture device. Supply a real video track from a test canvas.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = ({ video, audio }) => {
      if (!video || audio) throw new Error("Expected camera only");
      const canvas = document.createElement("canvas");
      const stream = canvas.captureStream(10);
      const context = canvas.getContext("2d");
      const draw = () => {
        if (!stream.active) return;
        context.fillRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(draw);
      };
      draw();
      return Promise.resolve(stream);
    };
  });
  await button("Přidat fotku jídla").click();
  await button("Vygenerovat obrázek").waitFor();
  await button("Vyfotit").click();
  await page.waitForFunction(() => document.querySelector("video")?.videoWidth > 0);
  const track = await page
    .locator("video")
    .evaluateHandle((video) => video.srcObject.getVideoTracks()[0]);
  await button("Vyfotit").click();
  const tile = button("Změnit fotku jídla");
  await tile.waitFor();
  if (await track.evaluate((t) => t.readyState !== "ended"))
    throw new Error("Camera remained open after capture");
  const preview = tile.locator("img");
  const captured = await preview.getAttribute("src");
  await tile.click();
  const chooser = page.waitForEvent("filechooser");
  await button("Nahrát obrázek").click();
  const buffer = await page.screenshot({ type: "jpeg" });
  await (await chooser).setFiles({ name: "test.jpg", mimeType: "image/jpeg", buffer });
  await page.waitForFunction((previous) => {
    const image = document.querySelector('[aria-label="Změnit fotku jídla"] img');
    return image && image.src !== previous && image.naturalWidth > 0;
  }, captured);
}

async function checkDialogEntrance(page, label, property, open) {
  await page.evaluate(
    ({ target, prop }) => {
      globalThis.dialogEntrance = { animated: false, props: "" };
      const sample = () => {
        const dialog = document.querySelector(`dialog[open][aria-label="${target}"]`);
        if (dialog) {
          const style = getComputedStyle(dialog);
          globalThis.dialogEntrance.props = style.transitionProperty;
          if (style[prop] && style[prop] !== "none") globalThis.dialogEntrance.animated = true;
          if (!globalThis.dialogEntrance.animated) requestAnimationFrame(sample);
        } else {
          requestAnimationFrame(sample);
        }
      };
      requestAnimationFrame(sample);
    },
    { target: label, prop: property },
  );
  await open();
  await page.getByRole("dialog", { name: label, exact: true }).waitFor();
  await page.waitForFunction(
    ({ target, prop }) => {
      const dialog = document.querySelector(`dialog[open][aria-label="${target}"]`);
      return dialog && getComputedStyle(dialog)[prop] === "none";
    },
    { target: label, prop: property },
  );
  const result = await page.evaluate(() => globalThis.dialogEntrance);
  if (!(result.animated && result.props.includes(property)))
    throw new Error(
      `Dialog "${label}" must animate ${property} on entrance: ${JSON.stringify(result)}`,
    );
}

async function desktopCreateIngredient(page, field) {
  await page.setViewportSize({ width: 390, height: 800 });
  await field.fill("Mořská");
  await checkDialogEntrance(page, "Nová surovina", "translate", () =>
    page.getByRole("option", { name: "+ Nová surovina „Mořská“" }).click(),
  );
  const dialog = page.getByRole("dialog", { name: "Nová surovina", exact: true });
  const name = dialog.getByLabel("Název", { exact: true });
  if ((await name.inputValue()) !== "Mořská") throw new Error("Missing search term");
  for (const width of [390, 820, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const box = await dialog.boundingBox();
    if (
      !box ||
      (width === 390
        ? box.x !== 0 || box.width !== width || Math.abs(box.y + box.height - 800) > 1
        : box.x <= 0 || box.y <= 0 || Math.abs(2 * box.x + box.width - width) > 1)
    )
      throw new Error(`Wrong new ingredient layout at ${width}px: ${JSON.stringify(box)}`);
  }
  await name.fill("Sůl");
  await dialog.getByLabel("Velikost balení", { exact: true }).fill("500");
  const unit = dialog.getByRole("combobox", { name: "Jednotka balení" });
  await unit.fill("g");
  await dialog.getByRole("option", { name: gramOption }).click();
  await dialog.getByRole("button", { name: "+ Přidat balení" }).click();
  await dialog.getByRole("button", { name: "Přidat surovinu" }).click();
  await dialog.waitFor({ state: "hidden" });
}

async function desktopIngredients(potatoId) {
  const page = await visit("/?desktop=1", 1280, 800);
  await page.getByRole("button", { name: "Plán", exact: true }).click();
  await checkDialogEntrance(page, "Nový recept", "scale", () =>
    page.getByRole("button", { name: "+ Nový recept" }).click(),
  );
  await desktopPhoto(page);
  const field = page.getByRole("combobox", { name: "Surovina" });
  await field.click();
  const potato = page.getByRole("option", { name: "Brambory", exact: true });
  await potato.waitFor();
  await checkIngredientChoices(page);
  await field.pressSequentially("bram");
  await field.press("ArrowDown");
  if (
    (await potato.getAttribute("aria-selected")) !== "true" ||
    (await potato.getAttribute("tabindex")) !== "-1" ||
    (await field.getAttribute("aria-activedescendant")) !== (await potato.getAttribute("id"))
  )
    throw new Error("Keyboard highlight is missing from the ingredient list");
  await field.press("Enter");
  await potato.waitFor({ state: "hidden" });
  if ((await field.inputValue()) !== "Brambory") throw new Error("Keyboard lookup failed");
  await page.waitForFunction(
    (id) =>
      [...document.querySelectorAll("dialog[open] img")].some(
        (img) => img.src.endsWith(`/api/photos/${id}`) && img.naturalWidth > 0,
      ),
    potatoId,
  );
  await desktopCreateIngredient(page, field);
  if (!(await field.evaluate((node) => node === document.activeElement)))
    throw new Error("Picking an ingredient lost focus");
  if ((await field.inputValue()) !== "Sůl") throw new Error("New ingredient lost");
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "+ Další surovina" }).click();
  await field.nth(1).click();
  await potato.waitFor();
  await page.getByRole("button", { name: "Odebrat surovinu Sůl" }).click();
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  if ((await field.count()) !== 1) throw new Error("Removing an ingredient failed");
  await page.setViewportSize({ width: 1280, height: 600 });
  for (let i = 0; i < 9; i++) await page.getByRole("button", { name: "+ Další surovina" }).click();
  await field.first().evaluate((node) => node.scrollIntoView({ block: "start" }));
  await field.first().click();
  await potato.waitFor();
  await checkIngredientChoices(page);
  await page.close();
}
// The web consent names OpenAI first, then Google Gemini, and only then may the request allow it.
async function desktopGeneration(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Upravit Brambory").click();
  await button("Změnit fotku položky Brambory").click();
  const drawer = page.getByRole("dialog", { name: "Fotka položky" });
  let sent = 0;
  page.on("request", (sending) => {
    if (sending.url() === `${origin}/api/photos/generate`) sent += 1;
  });
  await drawer.getByRole("button", { name: "Vygenerovat obrázek", exact: true }).click();
  await drawer.getByText("pošle jen název položky, nejdřív službě OpenAI").waitFor();
  await drawer.getByText("pošle stejný název službě Google Gemini").waitFor();
  if (sent !== 0) throw new Error("Nothing should be sent before the generation is confirmed");
  const jpeg = await page.screenshot({ type: "jpeg" });
  await page.route(
    `${origin}/api/photos/generate`,
    (route) => route.fulfill({ contentType: "image/jpeg", body: jpeg }),
    { times: 1 },
  );
  const request = page.waitForRequest(`${origin}/api/photos/generate`);
  await drawer.getByRole("button", { name: "Odeslat a vygenerovat", exact: true }).click();
  const body = (await request).postDataJSON();
  if (
    body.fallback !== "gemini" ||
    body.name !== "Brambory" ||
    body.subject !== "ingredient" ||
    body.ingredients.length !== 0 ||
    Object.keys(body).length !== 5
  )
    throw new Error("A confirmed web generation should send the item name and Gemini fallback");
  await drawer.waitFor({ state: "hidden" });
}
async function shoppingPhoto(potatoId) {
  const page = await visit("/?desktop=1", 1280, 800);
  const input = page.getByPlaceholder("Co je potřeba?");
  await input.fill("bram");
  await page.getByRole("option", { name: "Brambory", exact: true }).click();
  const tile = page.getByRole("button", { name: "Změnit fotku položky Brambory", exact: true });
  const image = tile.locator("img");
  if ((await image.getAttribute("src")) !== `/api/photos/${potatoId}`)
    throw new Error("The shopping draft did not reuse the recipe ingredient photo");
  const added = pushed(page, "add", "Brambory");
  await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
  await added;
  await page.getByLabel("Koupit Brambory", { exact: true }).waitFor();
  await page.waitForFunction(
    (id) =>
      [...document.images].some(
        (img) => img.src.endsWith(`/api/photos/${id}`) && img.naturalWidth > 0,
      ),
    potatoId,
  );
  await desktopGeneration(page);
  await page.close();
  const mobile = await visit("/app/", 320, 740);
  await mobile.getByLabel("Fotka: Brambory", { exact: true }).waitFor();
  await checkWidth(mobile);
  await mobile.getByRole("button", { name: "Přidat položku", exact: true }).click();
  const field = mobile.getByPlaceholder("Např. jogurt");
  await field.waitFor();
  // Saving after a reload also has no previous screen to pop.
  await mobile.reload();
  await field.waitFor();
  const unit = mobile.getByLabel("Jednotka", { exact: true });
  if ((await unit.getAttribute("autocapitalize")) !== "none")
    throw new Error("Unit keyboard should start in lowercase");
  const hint = await field.evaluate((element) => getComputedStyle(element, "::placeholder").color);
  if (hint !== "rgb(89, 99, 88)") throw new Error(`Unexpected placeholder color: ${hint}`);
  await field.fill("Hrušky");
  await mobile.getByRole("button", { name: "Přidat fotku: Hrušky" }).click();
  const chooser = mobile.waitForEvent("filechooser");
  await mobile.getByRole("button", { name: "Nahrát obrázek" }).click();
  const buffer = await mobile.screenshot({ type: "jpeg" });
  await (await chooser).setFiles({ name: "pear.jpg", mimeType: "image/jpeg", buffer });
  await mobile.getByRole("button", { name: "Změnit fotku: Hrušky" }).waitFor();
  await field.fill("hrusky");
  await mobile.getByRole("button", { name: "Změnit fotku: hrusky" }).waitFor();
  await field.fill("Jablka");
  await mobile.getByRole("button", { name: "Přidat fotku: Jablka" }).waitFor();
  await field.fill("Hrušky");
  const saved = pushed(mobile, "add", "itemPhoto");
  await mobile.getByRole("button", { name: "Přidat na seznam" }).click();
  await saved;
  await swipeRemoval(mobile);
  await scrolledSwipe(mobile);
  await mobile.close();
}

async function packageLink(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: householdUnits }).click();
  await button("+ Přidat jednotku").click();
  await page.getByLabel("Název jednotky").fill("pytel");
  const saved = pushed(page, "unit", "pytel");
  await button("Přidat").click();
  await saved;
  await button("Propojit jednotky").click();
  const units = page.getByRole("combobox", { name: "Jednotka" });
  await units.first().selectOption({ label: "pytel" });
  await units.last().selectOption({ label: "gram" });
  await page.getByRole("textbox", { name: "Množství" }).last().fill("500");
  const ingredient = page.getByRole("combobox", { name: "Platí jen pro surovinu" });
  const inset = await ingredient.evaluate((field) => {
    const css = getComputedStyle(field);
    return css.paddingInlineEnd === "40px" && css.backgroundPositionX.includes("14px");
  });
  if (!inset) throw new Error("Missing shared select arrow inset");
  await ingredient.selectOption({ label: "Brambory" });
  const linked = pushed(page, "link", "forItem");
  await button("Propojit jednotky").click();
  await linked;
  await button("Zpět").click();
}

async function captureHaptics(page) {
  await page.evaluate(() => {
    globalThis.pulses = [];
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: (pulse) => {
        globalThis.pulses.push(pulse);
        return true;
      },
    });
  });
}

async function dragBack(page, row, potatoes) {
  const moved = await row.boundingBox();
  const next = await potatoes.boundingBox();
  if (!(moved && next)) throw new Error("Missing moved ingredient");
  await dragRow(page, moved, { y: next.y + next.height + 12 });
  await page.waitForFunction(() => {
    const flour = document.querySelector('[aria-label="Mouka"]');
    const potato = document.querySelector('[aria-label="Brambory"]');
    const egg = document.querySelector('[aria-label="Vejce"]');
    return (
      potato &&
      flour &&
      egg &&
      potato.compareDocumentPosition(flour) & Node.DOCUMENT_POSITION_FOLLOWING &&
      flour.compareDocumentPosition(egg) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
}

async function checkLiftedIngredientPadding(page) {
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-testid="recipe-ingredients"]');
    return !node || new DOMMatrix(getComputedStyle(node).transform).m42 === 0;
  });
  const potato = page.getByText("Brambory", { exact: true });
  await potato.scrollIntoViewIfNeeded();
  const box = await potato.boundingBox();
  if (!box) throw new Error("Missing Brambory row");
  const session = await page.context().newCDPSession(page);
  const x = box.x + 8;
  const y = box.y + box.height / 2;
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.waitForTimeout(330);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y + 18 }],
    });
    const padding = await page.evaluate(() => {
      const body = document.querySelector('[aria-label="Brambory"]');
      const photo = document.querySelector('[aria-label="Upravit surovinu: Brambory"]');
      if (!(body && photo)) return null;
      let card = body.parentElement;
      while (card && getComputedStyle(card).boxShadow === "none") card = card.parentElement;
      if (!card) return null;
      const cardRect = card.getBoundingClientRect();
      const photoRect = photo.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      return {
        left: photoRect.left - cardRect.left,
        right: cardRect.right - bodyRect.right,
      };
    });
    if (!padding || padding.left < 8 || padding.right < 8)
      throw new Error(`Lifted ingredient row lacks horizontal padding: ${JSON.stringify(padding)}`);
  } finally {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  }
}

async function editPantryItemFromSwipe(page) {
  const potato = page.getByText("Brambory", { exact: true });
  await revealActions(page, potato, "Brambory", "Brambory");
  await page.getByRole("button", { name: "Upravit Brambory" }).click();
  const sheet = page.getByRole("dialog");
  const name = sheet.getByLabel("Název", { exact: true });
  await name.waitFor();
  if ((await name.inputValue()) !== "Brambory") throw new Error("Wrong pantry item opened");
  await sheet.getByRole("button", { name: "Změnit fotku: Brambory" }).waitFor();
  await sheet.getByText("2 ks", { exact: true }).waitFor();
  const saved = pushed(page, "set", "commonPacks");
  await sheet.getByLabel("Velikost", { exact: true }).fill("500");
  await sheet.getByRole("combobox", { name: "Jednotka", exact: true }).fill("g");
  await sheet.getByRole("option", { name: gramOption }).first().click();
  await sheet.getByRole("button", { name: "+ Přidat balení" }).click();
  await sheet.getByText("500 g", { exact: true }).waitFor();
  await saved;
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await revealActions(page, potato, "Brambory", "Brambory");
  await page.getByRole("button", { name: "Upravit Brambory" }).click();
  await sheet.getByText("500 g", { exact: true }).waitFor();
  const restored = pushed(page, "set", "commonPacks");
  await sheet.getByRole("button", { name: "Odebrat 500 g" }).click();
  await sheet.getByText("500 g", { exact: true }).waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await restored;
}

async function ingredientActions(page) {
  const flourRows = page.getByText("Mouka", { exact: true });
  const row = flourRows.first();
  const potatoes = page.getByText("Brambory", { exact: true });
  await checkLiftedIngredientPadding(page);
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  const target = await potatoes.boundingBox();
  if (!(box && target)) throw new Error("Missing ingredients");
  await dragRow(page, box, target);
  await page.waitForFunction(() => {
    const flour = document.querySelector('[aria-label="Mouka"]');
    const potato = document.querySelector('[aria-label="Brambory"]');
    return (
      flour && potato && flour.compareDocumentPosition(potato) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
  await dragBack(page, row, potatoes);
  await editPantryItemFromSwipe(page);
  await row.click();
  const field = page.getByLabel("Surovina", { exact: true });
  if ((await field.inputValue()) !== "Mouka") throw new Error("Wrong ingredient opened");
  await page.getByLabel("Množství", { exact: true }).fill("17");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByText("17", { exact: true }).waitFor();
  await revealActions(page, row, "Mouka", "Mouka");
  await page.getByRole("button", { name: "Odebrat Mouka" }).click();
  await flourRows.nth(1).waitFor({ state: "hidden" });
  await row.waitFor();
  await page.getByText("17", { exact: true }).waitFor({ state: "hidden" });
}

async function revealActions(page, row, name = "Hrušky", rowLabel = `Koupeno ${name}`) {
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  if (!box) throw new Error("Missing shopping row");
  const pencil = page.getByLabel(`Upravit ${name}`, { exact: true }).first();
  const underneath = await pencil.boundingBox();
  const item = page.getByLabel(rowLabel, { exact: true }).first();
  const closed = await item.boundingBox();
  const session = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  for (const x of [220, 195, 160, 120, 80]) {
    await session.send("Input.dispatchTouchEvent", {
      type: x === 220 ? "touchStart" : "touchMove",
      touchPoints: [{ x, y }],
    });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
  for (const verb of ["Upravit", "Odebrat"]) {
    await page.waitForFunction((label) => {
      const button = document.querySelector(`[aria-label="${label}"]`);
      if (!button) return false;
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
    await action.locator("svg").waitFor();
    if ((await action.textContent())?.trim()) throw new Error("Expected an icon-only action");
  }
  const opened = await row.boundingBox();
  const edit = await pencil.boundingBox();
  const card = await item.boundingBox();
  if (!(card && edit) || edit.x !== underneath?.x || card.x + card.width > edit.x)
    throw new Error("The card must slide clear of stationary actions");
  if (!(opened && closed) || card.x >= closed.x || opened.x - box.x !== card.x - closed.x)
    throw new Error("The contents must travel the same distance as the card");
}

async function scrolledSwipe(page) {
  const name = "Rajčata cherry loupaná v plechovce 400 g";
  for (const item of [name, ...Array.from({ length: 9 }, (_, i) => `Jablko ${i}`)]) {
    await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
    await page.getByPlaceholder("Např. jogurt").fill(item);
    await page.getByRole("button", { name: "Přidat na seznam", exact: true }).click();
    await page.getByText(item, { exact: true }).waitFor();
  }
  const list = page.getByLabel("Položky", { exact: true });
  const row = page.getByText(name, { exact: true });
  await row.scrollIntoViewIfNeeded();
  const top = await list.evaluate((node) => node.scrollTop);
  await revealActions(page, row, name);
  if ((await list.evaluate((node) => node.scrollTop)) !== top)
    throw new Error("Revealing actions on a wrapped name moved the list");
  const next = "Jablko 8";
  await revealActions(page, page.getByText(next, { exact: true }), next);
}

async function holdAndDrag(page, row) {
  const dialog = page.getByRole("dialog");
  await row.hover();
  await page.mouse.down();
  await page.waitForTimeout(330);
  await page.mouse.up();
  await page.waitForTimeout(200);
  if (
    (await dialog.isVisible()) ||
    !(await page.getByLabel("Koupeno Hrušky", { exact: true }).isVisible())
  )
    throw new Error("An interrupted hold opened a dialog or recorded a purchase");
  await captureHaptics(page);
  await row.hover();
  await page.mouse.down();
  await page.waitForTimeout(560);
  if (await dialog.isVisible()) throw new Error("Picker appeared before release");
  await page.mouse.up();
  await dialog.waitFor();
  const pulses = await page.evaluate(() => globalThis.pulses);
  if (
    !Array.isArray(pulses[0]) ||
    pulses.filter((p) => p === 6).length !== 1 ||
    pulses.at(-1) !== 6
  )
    throw new Error(`Expected one opening tick, got ${JSON.stringify(pulses)}`);
  const other = dialog.getByText("Jiné množství", { exact: true });
  await other.click();
  await dialog.getByText("Kolik berete?", { exact: true }).waitFor();
  await dialog.getByLabel("Přidat balení", { exact: true }).click();
  await page.keyboard.press("Escape");
  await other.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  const box = await row.boundingBox();
  const potato = page.getByText("Brambory", { exact: true });
  const target = await potato.boundingBox();
  if (!(box && target) || target.y >= box.y) throw new Error("Expected pears below potatoes");
  const moved = pushed(page, "move");
  await dragRow(page, box, target);
  await moved;
  await page.waitForFunction(() => {
    const pears = document.querySelector('[aria-label="Koupeno Hrušky"]');
    const potatoes = document.querySelector('[aria-label="Koupeno Brambory"]');
    return (
      pears &&
      potatoes &&
      pears.compareDocumentPosition(potatoes) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
  if (await dialog.isVisible()) throw new Error("Drag also opened a dialog");
}

async function swipeRemoval(page) {
  const row = page.getByText("Hrušky", { exact: true });
  await row.waitFor();
  await holdAndDrag(page, row);
  await revealActions(page, row);
  await page.locator('[aria-label^="Upravit"][aria-label*="Hrušky"]').click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Název", { exact: true }).waitFor();
  if (await dialog.getByText("Uložit", { exact: true }).isVisible())
    throw new Error("An existing item should autosave");
  const drift = await page
    .getByLabel("Položky", { exact: true })
    .evaluate((list) => list.scrollLeft);
  if (drift !== 0) throw new Error("Swiping shifted the entire list");
  await dialog.getByLabel("Název", { exact: true }).fill("Hrušky zelené");
  await dialog.getByRole("button", { name: "Změnit fotku: Hrušky zelené" }).click();
  await dialog.getByRole("button", { name: "Nahrát obrázek" }).waitFor();
  await page.keyboard.press("Escape");
  const name = await dialog.getByLabel("Název", { exact: true }).inputValue();
  if (name !== "Hrušky zelené") throw new Error("Closing photo choices discarded the draft");
  await page.mouse.click(10, 12);
  await dialog.waitFor({ state: "hidden" });
  const renamed = page.getByText("Hrušky zelené", { exact: true });
  await renamed.waitFor();
  await revealActions(page, renamed, "Hrušky zelené");
  const trash = page.locator('[aria-label^="Odebrat"][aria-label*="Hrušky"]');
  await trash.click();
  const toast = page.getByRole("button", { name: "Odebráno: Hrušky zelené. Vrátit" });
  await renamed.waitFor({ state: "hidden" });
  await toast.click();
  await page.getByLabel("Fotka: Hrušky zelené", { exact: true }).waitFor();
  const phone = page.viewportSize();
  await page.setViewportSize({ width: 965, height: 810 });
  await renamed.click({ delay: 600 });
  await dialog.getByText("Jiné množství", { exact: true }).waitFor();
  const close = dialog
    .getByRole("button", { name: "Zavřít", exact: true })
    .filter({ has: page.locator("svg") });
  const x = await close.boundingBox();
  if (!x || x.x < 500 || x.width < 44 || x.height < 44)
    throw new Error("Missing unfolded close target");
  await close.click();
  await dialog.waitFor({ state: "hidden" });
  await page.setViewportSize(phone);
  await revealActions(page, renamed, "Hrušky zelené");
  await trash.click();
  await toast.waitFor();
  const start = Date.now();
  await toast.waitFor({ state: "hidden", timeout: 8000 });
  if (Date.now() - start < 4000 || (await renamed.isVisible()))
    throw new Error("Unexpected Undo expiry");
}

async function desktop() {
  const page = await visit("/?desktop=1", 1280, 800);
  await page.getByRole("button", { name: "Seznam", exact: true }).click();
  const input = page.getByPlaceholder("Co je potřeba?");
  await input.fill("Молоко");
  await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
  const buy = page.getByLabel("Koupit Молоко", { exact: true });
  await buy.waitFor();
  await checkWidth(page);
  await page.reload();
  await page.getByRole("button", { name: "Otevřít nákup", exact: true }).click();
  await buy.click();
  await page.waitForFunction(() => {
    const basket = document.querySelector('section[aria-label="V košíku"]');
    const list = document.querySelector('[aria-label="Nákupní seznam"]')?.firstElementChild;
    return (
      list &&
      basket &&
      basket.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 1
    );
  });
  const undone = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/sync/push") &&
      response.ok() &&
      response.request().postData()?.includes('"kind":"undo"'),
  );
  await page.getByText("Vrátit", { exact: true }).first().click();
  await buy.waitFor();
  await undone;
  // Record offline, then reconnect without reloading or asking: the client uploads by itself.
  await page.unrouteAll({ behavior: "wait" });
  await page.context().setOffline(true);
  await input.fill("Chléb");
  await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
  await page.getByLabel("Koupit Chléb", { exact: true }).waitFor();
  await checkQuietSync(page);
  const added = pushed(page, "add", "Chléb");
  await connect(page);
  await page.context().setOffline(false);
  await added;
  await checkQuietSync(page);
  await page.getByRole("button", { name: "Domácnost", exact: true }).click();
  await packageLink(page);
  await page.getByRole("link", { name: "Nainstalovat aplikaci pro Android" }).click();
  await page.waitForURL(`${origin}/?install=android`);
  await page.close();
}
async function androidInstall() {
  const page = await visit("/", 320, 740);
  const apk = Buffer.from("synthetic signed apk for the install journey");
  const sha256 = createHash("sha256").update(apk).digest("hex");
  const latest = `${origin}/api/mobile/releases/latest`;
  await page.route(latest, (route) => route.fulfill({ status: 404, body: "" }));
  await checkWidth(page);
  await page.getByRole("link", { name: "Stáhnout pro Android" }).click();
  await page.waitForURL(`${origin}/?install=android`);
  await page.getByText("Aplikace pro Android zatím na tomto serveru není vydaná.").waitFor();
  await checkWidth(page);
  await page.unroute(latest);
  await page.route(latest, (route) =>
    route.fulfill({
      json: {
        version: "9.9.9",
        versionCode: 999,
        apkUrl: `${origin}/api/mobile/releases/9.9.9/apk`,
        apkSha256: sha256,
        sizeBytes: apk.byteLength,
        minSupportedVersionCode: 1,
        minSupportedJsApiVersion: 1,
      },
    }),
  );
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  await page.getByText(sha256, { exact: true }).waitFor();
  const setup = await page.getByRole("link", { name: "Přidat do Obtainium" }).getAttribute("href");
  if (!(setup?.startsWith("obtainium://app/") && decodeURIComponent(setup).includes(latest)))
    throw new Error("Missing Obtainium setup for this server");
  await checkWidth(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Stáhnout APK" }).click(),
  ]);
  // Chromium downloads bypass request routing and this deployment publishes no APK, so check
  // that the browser starts the same-origin download. Server tests cover the APK bytes.
  const started = `${download.url()} ${download.suggestedFilename()}`;
  if (started !== `${origin}/api/mobile/releases/9.9.9/apk namko-9.9.9.apk`)
    throw new Error(`Unexpected APK download ${started}`);
  await download.cancel();
  await page.getByRole("button", { name: "Українська" }).click();
  const ukrainianSetup = await page
    .getByRole("link", { name: "Додати до Obtainium" })
    .getAttribute("href");
  if (!decodeURIComponent(ukrainianSetup).includes("Нямко"))
    throw new Error("Missing Ukrainian Obtainium name");
  await page.getByRole("heading", { name: "Ручне налаштування" }).waitFor();
  await page.getByRole("link", { name: "Завантажити APK" }).waitFor();
  await page.getByText(sha256, { exact: true }).waitFor();
  await checkWidth(page);
  await page.getByRole("button", { name: "Čeština" }).click();
  await page.getByRole("link", { name: "Pokračovat na webu" }).click();
  await page.waitForURL(`${origin}/app`);
  await page.close();
}
async function checkBasketBelowFold(page) {
  await page.waitForFunction(() => {
    const list = document.querySelector('[aria-label="Položky"]');
    const basket = list?.querySelector('[data-testid="shopping-basket"]');
    return (
      list &&
      basket &&
      basket.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 1
    );
  });
}

async function installed() {
  const page = await visit("/app/", 390, 844);
  await page.getByText("Молоко", { exact: true }).first().waitFor();
  await checkWidth(page);
  const emptyCart = page.getByRole("img", { name: "Prázdný košík" });
  await emptyCart.locator("svg").waitFor();
  const basketTitle = page.getByText("V košíku", { exact: true });
  if (await basketTitle.count()) throw new Error("Empty basket has a title");
  await checkBasketBelowFold(page);
  // Short lists start directly under progress, with a full-width add button.
  await page.waitForFunction(() => {
    const rows = document.querySelectorAll('[role="checkbox"][aria-label^="Koupeno "]');
    const row = rows[0]?.getBoundingClientRect();
    const list = document.querySelector('[aria-label="Položky"]')?.getBoundingClientRect();
    const add = document.querySelector('[aria-label="Přidat položku"]')?.getBoundingClientRect();
    if (!(row && list && add)) return false;
    const gap = row.top - list.top;
    return gap >= 0 && gap <= 40 && add.width >= list.width - 48;
  });
  await page
    .waitForFunction(() => navigator.serviceWorker.controller !== null)
    .catch(async (error) => {
      const diagnostic = await page.evaluate(async () => ({
        registrations: (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope),
        caches: await caches.keys(),
      }));
      throw new AggregateError([error, ...errors], JSON.stringify(diagnostic));
    });
  // With the stream down and nothing queued, only the online listener prompts a fresh pull.
  const catchUp = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/api/sync/pull",
    { timeout: 3000 },
  );
  await page.evaluate(() => globalThis.dispatchEvent(new Event("online")));
  await catchUp;
  await page.unrouteAll({ behavior: "wait" });
  await page.context().setOffline(true);
  await page.reload();
  await page.getByText("Молоко", { exact: true }).first().waitFor();
  await captureHaptics(page);
  await page.getByLabel("Koupeno Молоко", { exact: true }).click();
  const undo = page.getByLabel("Vrátit Молоко", { exact: true });
  await undo.waitFor();
  await basketTitle.waitFor();
  await checkBasketBelowFold(page);
  const taps = await page.evaluate(() => globalThis.pulses);
  if (taps.length !== 1 || taps[0] !== 6) throw new Error("Expected just one purchase tick");
  await emptyCart.waitFor({ state: "detached" });
  await page.getByText("Chléb", { exact: true }).click();
  await page.getByText("Vše je v košíku!", { exact: true }).waitFor();
  await page.getByText("Zbývá 0 · V košíku 2", { exact: true }).waitFor();
  await checkBasketBelowFold(page);
  await page.getByRole("button", { name: finishButton }).waitFor();
  await page.getByLabel("Vrátit Chléb", { exact: true }).click();
  await page.getByLabel("Koupeno Chléb", { exact: true }).waitFor();
  await checkBasketBelowFold(page);
  await page.waitForFunction(() => {
    const list = document.querySelector('[aria-label="Položky"]')?.getBoundingClientRect();
    const row = document.querySelector('[aria-label="Koupeno Chléb"]')?.getBoundingClientRect();
    return list && row && row.top >= list.top && row.bottom <= list.bottom;
  });
  await page.reload();
  await undo.waitFor();
  await checkQuietSync(page);
  // Reconnect without reloading or tapping anything: the queued purchase uploads by itself.
  const uploaded = pushed(page, "buy");
  await connect(page);
  await page.context().setOffline(false);
  await uploaded;
  await checkQuietSync(page);
  await page.reload();
  await undo.waitFor();
  const privateCache = await page.evaluate(async () => {
    const lists = await Promise.all(
      (await caches.keys()).map(async (key) => (await caches.open(key)).keys()),
    );
    return lists.flat().some((request) => new URL(request.url).pathname.startsWith("/api/"));
  });
  if (privateCache) throw new Error("Private API response in CacheStorage");
}
async function homeAccessRequest() {
  await Effect.runPromise(household.as("marta@example.invalid").request("GET", "/api/household"));
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", (error) => errors.push(error));
  page.setDefaultTimeout(15000);
  await connect(page);
  let holdMembers = null;
  let releaseMembers = null;
  let membersHit = null;
  await page.route(`${origin}/api/household/members**`, async (route) => {
    if (holdMembers !== null) {
      membersHit?.();
      await holdMembers;
    }
    await route.fallback();
  });
  await page.goto(`${origin}/app/`);
  const requestCard = page.getByText("Žádost o přístup", { exact: true });
  await requestCard.waitFor();
  const householdButton = page.getByRole("button", { name: "Domácnost" });
  const initialBefore = (await householdButton.textContent())?.trim() ?? "";
  if (initialBefore.length === 0) throw new Error("Header missed household avatar initials");

  await page.getByRole("tab", { name: "Kuchařka" }).click();
  await page.getByText("Vaše recepty", { exact: true }).waitFor();

  // Hold the focus-triggered directory refresh and verify Home keeps the request and initials without flickering.
  const hitPromise = new Promise((resolve) => {
    membersHit = resolve;
  });
  holdMembers = new Promise((resolve) => {
    releaseMembers = resolve;
  });
  await page.getByRole("tab", { name: "Domů" }).click();
  await hitPromise;
  if (!(await requestCard.isVisible())) {
    throw new Error("Home dropped pending access request during in-flight refresh");
  }
  if ((await page.getByText("Kde začít?", { exact: true }).count()) !== 0) {
    throw new Error("Home flickered to empty state during in-flight refresh");
  }
  if (((await householdButton.textContent())?.trim() ?? "") !== initialBefore) {
    throw new Error("Header dropped household initials during in-flight refresh");
  }
  holdMembers = null;
  releaseMembers?.();

  // Approve the pending request and verify Home drops the card once back on Home.
  await page.getByRole("button", { name: "Zobrazit žádost", exact: true }).click();
  await page.getByRole("heading", { name: "Domácnost", exact: true }).waitFor();
  await page.getByRole("button", { name: "Zobrazit žádost", exact: true }).click();
  const refreshed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/household/members" && response.ok(),
  );
  await page.getByRole("button", { name: "Schválit", exact: true }).click();
  await refreshed;
  await page.getByRole("button", { name: "Zpět do domácnosti", exact: true }).click();
  await page.getByRole("link", { name: "Zpět", exact: true }).click();
  await page.getByText("Kde začít?", { exact: true }).waitFor();
  if ((await requestCard.count()) !== 0) {
    throw new Error("Home kept approved access request after decision");
  }
  await page.close();
}

try {
  // The Czech journey adds a recipe to the shared household.
  await ukrainianFirstVisit();
  await homeAccessRequest();
  await emptyHistory();
  const potatoId = await emptyShopping();
  await landing();
  await desktopIngredients(potatoId);
  await desktop();
  await languages();
  await androidInstall();
  await installed();
  await shoppingPhoto(potatoId);
  if (errors.length > 0) throw new AggregateError(errors, "Unhandled client errors");
} finally {
  await browser.close();
  await household.close();
}

async function dragRow(page, box, target) {
  const session = await page.context().newCDPSession(page);
  const x = box.x + 8;
  const y = box.y + box.height / 2;
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(330);
  for (let step = 1; step <= 9; step++) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y + ((target.y - y) * step) / 9 }],
    });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}
