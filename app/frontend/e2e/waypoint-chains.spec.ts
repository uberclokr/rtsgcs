import { test, expect } from "@playwright/test";

// Slice 5 key flow: spawn (build-and-drop), launch, then Shift+right-click to queue waypoints, and
// confirm a chain is drawn (gold polyline + dots) on the globe. Needs the full stack up (backend +
// frontend); the sim orchestrator creates the mock unit in-process via the debug menu (Slice 7), so
// no external mock_drone is required.
test("Shift+right-click queues a waypoint chain and draws it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("RTSGCS", { exact: true })).toBeVisible();
  await page.waitForFunction(() => !!window.__viewer?.scene, null, { timeout: 30000 });
  await page.waitForTimeout(3000); // let terrain tiles load so getHeight()/globe.pick resolve

  // Build-and-drop a small fleet, then wait for the entities to stream in.
  const vp0 = page.viewportSize()!;
  await page.getByRole("button", { name: /debug/ }).click();
  await page.getByRole("button", { name: "queue one copter" }).click();
  await page.getByRole("button", { name: "queue one copter" }).click();
  await page.mouse.click(vp0.width / 2, vp0.height / 2);
  await page.waitForTimeout(1500);
  const gotUnits = await page
    .waitForFunction(() => {
      const v = window.__viewer;
      return !!v && !!v.entities && v.entities.values.length > 0;
    }, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!gotUnits, "spawn produced no telemetry (run with the backend for the full E2E)");

  // Frame the camera on the units so the centre right-click hits a unit and the shift-clicks land on
  // the globe near them (the fixed start camera may not include the units).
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
  await page.waitForTimeout(3000); // let terrain tiles load so the right-click globe.pick resolves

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
  // Click near the edges (away from the unit cluster) so each lands on open globe, not a unit.
  for (const [fx, fy] of [[0.82, 0.45], [0.2, 0.78]] as const) {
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
