import { test, expect } from "@playwright/test";

// Slice 7 / PRD story 29: an in-flight order must survive a browser refresh. Spawn a unit
// (build-and-drop), launch it, queue a waypoint chain so there is live order state, then RELOAD the
// page and confirm the chain redraws itself from the backend's snapshot-on-connect — without
// re-issuing any order. Needs the full stack (backend + frontend); the sim orchestrator now creates
// the mock unit in-process via the debug menu, so no external mock_drone is required.

/** Build-and-drop spawn (Slice 7): open the debug menu, queue copters, click the globe to drop. */
const spawnUnits = async (page: import("@playwright/test").Page, n = 2) => {
  const vp = page.viewportSize()!;
  await page.getByRole("button", { name: /debug/ }).click();
  for (let i = 0; i < n; i++) {
    await page.getByRole("button", { name: "queue one copter" }).click();
  }
  await page.mouse.click(vp.width / 2, vp.height / 2); // drop the queued units on the globe
  await page.waitForTimeout(1500);
};

const frameOnUnits = async (page: import("@playwright/test").Page) => {
  await page.evaluate(() => {
    const v = window.__viewer,
      C = window.Cesium;
    if (!v || !C) return;
    const now = C.JulianDate.now();
    const pts = v.entities.values
      .map((e) => e.position && e.position.getValue(now))
      .filter(Boolean);
    if (!pts.length) return;
    const sphere = C.BoundingSphere.fromPoints(pts);
    v.camera.flyToBoundingSphere(sphere, {
      duration: 0,
      offset: new C.HeadingPitchRange(0, -0.6, Math.max(1500, sphere.radius * 4)),
    });
  });
};

const waitForUnits = (page: import("@playwright/test").Page) =>
  page
    .waitForFunction(
      () => {
        const v = window.__viewer;
        return !!v && !!v.entities && v.entities.values.length > 0;
      },
      { timeout: 15000 },
    )
    .then(() => true)
    .catch(() => false);

const hasChainEntity = (page: import("@playwright/test").Page, timeout: number) =>
  page
    .waitForFunction(
      () =>
        (window.__viewer?.entities.values ?? []).some(
          (e: { id?: string }) => typeof e.id === "string" && e.id.startsWith("chain-"),
        ),
      { timeout },
    )
    .then(() => true)
    .catch(() => false);

test("an in-flight waypoint chain survives a browser refresh", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("RTSGCS", { exact: true })).toBeVisible({ timeout: 30000 });
  await page.waitForFunction(() => !!window.__viewer?.scene, null, { timeout: 30000 });
  await page.waitForTimeout(3000); // let terrain tiles load so getHeight()/globe.pick resolve

  await spawnUnits(page, 2); // build-and-drop the fleet this test needs (no boot-time units)
  const gotUnits = await waitForUnits(page);
  test.skip(!gotUnits, "spawn produced no telemetry (run with the backend for the full E2E)");

  await frameOnUnits(page);
  await page.waitForTimeout(1000);

  const vp = page.viewportSize()!;
  // Launch the whole group (grounded -> prompt -> Launch), then let them climb to airborne.
  await page.keyboard.press("Control+a");
  await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
  const launchBtn = page.getByRole("button", { name: "Launch" });
  if (await launchBtn.count()) await launchBtn.click();
  await page.waitForFunction(() => /selected:\s*[1-9]/.test(document.body.innerText));
  await page.waitForTimeout(7000); // climb to airborne

  // Queue two waypoints with Shift+right-click, far apart so the units stay en route a while.
  await page.keyboard.press("Control+a");
  for (const [fx, fy] of [[0.82, 0.45], [0.2, 0.78]] as const) {
    await page.keyboard.down("Shift");
    await page.mouse.click(vp.width * fx, vp.height * fy, { button: "right" });
    await page.keyboard.up("Shift");
    await page.waitForTimeout(500);
  }

  // Sanity: the chain is drawn before the reload.
  expect(await hasChainEntity(page, 5000)).toBe(true);

  // The refresh. A fresh page, fresh WebSocket — no orders re-issued from the client.
  await page.reload();
  await expect(page.getByText("RTSGCS", { exact: true })).toBeVisible({ timeout: 30000 });
  expect(await waitForUnits(page)).toBe(true);

  // The chain must reappear purely from the backend's snapshot-on-connect rehydrating order state.
  expect(await hasChainEntity(page, 8000)).toBe(true);
});
