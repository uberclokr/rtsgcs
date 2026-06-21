import { test, expect } from "@playwright/test";

// Slice 5 key flow: launch, then Shift+right-click to queue waypoints, and confirm a chain is
// drawn (gold polyline + dots) on the globe. Needs the full stack up (backend + mock_drone +
// frontend) for live units; skips cleanly when no telemetry is flowing.
test("Shift+right-click queues a waypoint chain and draws it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "RTSGCS" })).toBeVisible();

  const gotUnits = await page
    .waitForFunction(() => {
      const m = document.body.innerText.match(/units:\s*(\d+)/);
      return m && Number(m[1]) > 0;
    }, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!gotUnits, "no live telemetry (run with backend + mock_drone for the full E2E)");

  const vp = page.viewportSize()!;
  // Select all, launch them (grounded -> prompt).
  await page.keyboard.press("Control+a");
  await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
  const launchBtn = page.getByRole("button", { name: "Launch" });
  if (await launchBtn.count()) await launchBtn.click();
  await page.waitForFunction(() => /selected:\s*[1-9]/.test(document.body.innerText));
  await page.waitForTimeout(7000); // climb to airborne

  // Queue two waypoints with Shift+right-click.
  await page.keyboard.press("Control+a");
  for (const [fx, fy] of [[0.62, 0.32], [0.78, 0.45]] as const) {
    await page.keyboard.down("Shift");
    await page.mouse.click(vp.width * fx, vp.height * fy, { button: "right" });
    await page.keyboard.up("Shift");
    await page.waitForTimeout(500);
  }

  // A chain polyline entity should now exist for at least one unit.
  const hasChain = await page.waitForFunction(
    () =>
      (window.__viewer?.entities.values ?? []).some(
        (e: { id?: string }) => typeof e.id === "string" && e.id.startsWith("chain-"),
      ),
    { timeout: 5000 },
  ).then(() => true).catch(() => false);
  expect(hasChain).toBe(true);
});
