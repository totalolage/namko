import { createHash } from "node:crypto";
import { expect, test } from "./fixtures";
import { expectNoHorizontalOverflow } from "./helpers";

test.describe("landing page", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("renders without API requests and navigates into the app", async ({
    connectedPage: page,
    origin,
  }) => {
    const requests: string[] = [];
    page.on("request", (request) => {
      requests.push(new URL(request.url()).pathname);
    });

    await page.goto(origin);
    await expect(page.getByText("Stojíme při Ukrajině", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Jeden nákup pro celou domácnost." }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(
      requests.some((path) => path.startsWith("/api/")),
      "Landing page must not request household or release data",
    ).toBe(false);

    await page.getByRole("link", { name: "Otevřít aplikaci" }).click();
    await expect(page).toHaveURL(`${origin}/app`);
    await expect(page.getByRole("tab", { name: "Nákup" })).toBeVisible();
  });
});

test.describe("Android install flow", () => {
  test.use({ viewport: { width: 320, height: 740 } });

  test("handles missing release, retry, Obtainium link, APK download and language switch", async ({
    connectedPage: page,
    origin,
  }) => {
    const apk = Buffer.from("synthetic signed apk for the install journey");
    const sha256 = createHash("sha256").update(apk).digest("hex");
    const latest = `${origin}/api/mobile/releases/latest`;
    await page.route(latest, (route) => route.fulfill({ status: 404, body: "" }));

    await page.goto(origin);
    await expectNoHorizontalOverflow(page);
    await page.getByRole("link", { name: "Stáhnout pro Android" }).click();
    await expect(page).toHaveURL(`${origin}/?install=android`);
    await expect(
      page.getByText("Aplikace pro Android zatím na tomto serveru není vydaná."),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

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
    await expect(page.getByText(sha256, { exact: true })).toBeVisible();
    const setup = await page
      .getByRole("link", { name: "Přidat do Obtainium" })
      .getAttribute("href");
    expect(setup).not.toBeNull();
    expect(setup?.startsWith("obtainium://app/")).toBe(true);
    expect(decodeURIComponent(setup ?? "")).toContain(latest);
    await expectNoHorizontalOverflow(page);

    // Chromium downloads bypass request routing and this deployment publishes no APK,
    // so check that the browser starts the same-origin download. Server tests cover APK bytes.
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: "Stáhnout APK" }).click();
    const download = await downloadPromise;
    expect(`${download.url()} ${download.suggestedFilename()}`).toBe(
      `${origin}/api/mobile/releases/9.9.9/apk namko-9.9.9.apk`,
    );
    await download.cancel();

    await page.getByRole("button", { name: "Українська" }).click();
    const ukrainianSetup = await page
      .getByRole("link", { name: "Додати до Obtainium" })
      .getAttribute("href");
    expect(decodeURIComponent(ukrainianSetup ?? "")).toContain("Нямко");
    await expect(page.getByRole("heading", { name: "Ручне налаштування" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Завантажити APK" })).toBeVisible();
    await expect(page.getByText(sha256, { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Čeština" }).click();
    await page.getByRole("link", { name: "Pokračovat na webu" }).click();
    await expect(page).toHaveURL(`${origin}/app`);
  });
});
