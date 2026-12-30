import { expect, test } from "./fixtures";

test.describe("Home dashboard access requests", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("retains pending request across focus refresh, jumps straight to single request and clears after approval", async ({
    connectedPage: page,
    household,
    origin,
  }) => {
    await household.requestAs("marta@example.invalid", "GET", "/api/household");

    let holdMembers: Promise<void> | null = null;
    let releaseMembers: (() => void) | null = null;
    let membersHit: (() => void) | null = null;
    await page.route(`${origin}/api/household/members**`, async (route) => {
      if (holdMembers !== null) {
        membersHit?.();
        await holdMembers;
      }
      await route.fallback();
    });

    await page.goto(`${origin}/app/`);
    const requestCard = page.getByText("Žádost o přístup", { exact: true });
    await expect(requestCard).toBeVisible();
    await expect(page.getByRole("button", { name: "Účet a zařízení", exact: true })).toBeVisible();

    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await expect(page.getByText("Vaše recepty", { exact: true })).toBeVisible();

    // Hold the focus-triggered directory refresh and verify Home keeps the request without flickering.
    const hit = Promise.withResolvers<void>();
    const hold = Promise.withResolvers<void>();
    membersHit = hit.resolve;
    holdMembers = hold.promise;
    releaseMembers = hold.resolve;

    try {
      await page.getByRole("tab", { name: "Domů" }).click();
      await hit.promise;
      await expect(
        requestCard,
        "Home dropped pending access request during in-flight refresh",
      ).toBeVisible();
      await expect(
        page.getByText("Kde začít?", { exact: true }),
        "Home flickered to empty state during in-flight refresh",
      ).toHaveCount(0);
    } finally {
      holdMembers = null;
      releaseMembers?.();
    }

    // With one pending request, Home opens the decision screen directly.
    await page.getByRole("button", { name: "Zobrazit žádost", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Žádost o přístup", exact: true }),
    ).toBeVisible();
    const refreshed = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/household/members" && response.ok(),
    );
    await page.getByRole("button", { name: "Schválit", exact: true }).click();
    await refreshed;
    await page.getByRole("button", { name: "Zpět do domácnosti", exact: true }).click();
    await page.getByRole("tab", { name: "Domů" }).click();
    await expect(page.getByText("Kde začít?", { exact: true })).toBeVisible();
    await expect(requestCard, "Home kept approved access request after decision").toHaveCount(0);
  });
});
