import { test, expect } from "@playwright/test";

// Slice 4 key flow: assign a control group, deselect, recall it. Drives the real running app via
// keyboard, so it needs the full stack up (backend + mock_drone + frontend) for units to appear —
// e.g. `./scripts/dev.sh` + `python app/backend/mock_drone.py`, then `npm run e2e`. Skips cleanly
// when no telemetry is flowing (frontend-only CI) rather than flaking.
test("Ctrl+1 assigns a control group and 1 recalls it", async ({ page }) => {
  await page.goto("/");
  const hud = page.locator("div.font-mono").first();
  await expect(page.getByText("RTSGCS", { exact: true })).toBeVisible();

  // Wait for the CesiumViewer to mount with live unit entities — not just the HUD count, which
  // updates before the dynamically-imported viewer is ready (keyboard select-all no-ops otherwise).
  // If none arrive, the backend/mock isn't up — skip instead of failing.
  const gotUnits = await page
    .waitForFunction(() => {
      const v = window.__viewer;
      return !!v && !!v.entities && v.entities.values.length > 0;
    }, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!gotUnits, "no live telemetry (run with backend + mock_drone for the full E2E)");

  // Select everything, bind it to group 1.
  await page.keyboard.press("Control+a");
  await expect(hud).toContainText(/selected:\s*[1-9]/);
  await page.keyboard.down("Control");
  await page.keyboard.press("Digit1");
  await page.keyboard.up("Control");
  await expect(hud).toContainText(/groups:\s*1/);

  // Clear the selection, then recall the group and confirm it comes back.
  await page.keyboard.press("Escape");
  await expect(hud).toContainText("selected: 0");
  await page.keyboard.press("Digit1");
  await expect(hud).toContainText(/selected:\s*[1-9]/);
});
