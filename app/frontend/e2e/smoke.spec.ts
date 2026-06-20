import { test, expect } from "@playwright/test";

// Confirms the E2E harness boots the app. Replaced by real interaction specs (box-select,
// right-click order, drawn waypoint paths) in the MVP slices.
test("app loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "RTSGCS" })).toBeVisible();
});
