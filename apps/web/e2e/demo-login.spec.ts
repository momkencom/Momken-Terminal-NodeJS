import { test, expect } from "@playwright/test";

test.describe("Momken Terminal Demo Login & Dashboard E2E", () => {
  test("Quick Fill populates email and password inputs on /login", async ({ page }) => {
    await page.goto("/login");
    await expect(page).toHaveTitle(/Momken Terminal/);

    await expect(page.getByText("Momken Admin").first()).toBeVisible();
    await expect(page.getByText("DevOps Lead").first()).toBeVisible();
    await expect(page.getByText("Compliance Auditor").first()).toBeVisible();

    const quickFillButton = page
      .getByRole("button", { name: /Quick Fill|تعبئة الحقول/i })
      .first();
    await expect(quickFillButton).toBeVisible();
    await quickFillButton.click();

    await expect(page.locator("#login-email")).toHaveValue("admin@momken.local");
    await expect(page.locator("#login-password")).toHaveValue("MomkenDemo#2026!");
  });

  for (const persona of [
    { index: 0, name: "Momken Admin", email: "admin@momken.local" },
    { index: 1, name: "DevOps Lead", email: "devops@momken.local" },
    { index: 2, name: "Compliance Auditor", email: "auditor@momken.local" },
  ]) {
    test(`1-Click Sign In logs in as ${persona.name} and opens workspace`, async ({
      page,
    }) => {
      await page.goto("/login");

      const oneClickButton = page
        .getByRole("button", { name: /1-Click Sign In|دخول فوري بنقرة/i })
        .nth(persona.index);
      await expect(oneClickButton).toBeVisible();

      await Promise.all([
        page.waitForURL((url) => !url.pathname.startsWith("/login"), {
          timeout: 15000,
        }),
        oneClickButton.click(),
      ]);

      await expect(page.getByText(persona.email).first()).toBeVisible({
        timeout: 15000,
      });
    });
  }
});
