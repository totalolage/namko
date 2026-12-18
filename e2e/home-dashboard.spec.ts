import { expect, test } from "./fixtures";

test.describe("Home dashboard access requests", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("retains pending request and header initials across focus refresh and clears after approval", async ({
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
    const householdButton = page.getByRole("button", { name: "Domácnost" });
    const initialBefore = (await householdButton.textContent())?.trim() ?? "";
    expect(initialBefore.length, "Header missed household avatar initials").toBeGreaterThan(0);

    await page.getByRole("tab", { name: "Kuchařka" }).click();
    await expect(page.getByText("Vaše recepty", { exact: true })).toBeVisible();

    // Hold the focus-triggered directory refresh and verify Home keeps the request and initials without flickering.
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
      expect(
        (await householdButton.textContent())?.trim() ?? "",
        "Header dropped household initials during in-flight refresh",
      ).toBe(initialBefore);
    } finally {
      holdMembers = null;
      releaseMembers?.();
    }

    // Approve the pending request and verify Home drops the card once back on Home.
    await page.getByRole("button", { name: "Zobrazit žádost", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Domácnost", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Zobrazit žádost", exact: true }).click();
    const refreshed = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/household/members" && response.ok(),
    );
    await page.getByRole("button", { name: "Schválit", exact: true }).click();
    await refreshed;
    await page.getByRole("button", { name: "Zpět do domácnosti", exact: true }).click();
    await page.getByRole("link", { name: "Zpět" }).click();
    await expect(page.getByText("Kde začít?", { exact: true })).toBeVisible();
    await expect(requestCard, "Home kept approved access request after decision").toHaveCount(0);
  });
});
