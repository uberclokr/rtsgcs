import { test, expect } from "@playwright/test";

// Slice 6 key flows: minimap-click navigation and follow-selected toggle. Drives the running app,
// so it needs the full stack up (backend + mock_drone + frontend); skips cleanly without telemetry.

declare global {
  interface Window {
    __viewer: { camera: unknown; scene: unknown; canvas: HTMLCanvasElement; entities: { values: unknown[] } };
    Cesium: typeof import("cesium");
  }
}

async function cameraCenter(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const v = window.__viewer,
      C = window.Cesium;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cam = v.camera as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = v.scene as any;
    const ray = cam.getPickRay(new C.Cartesian2(v.canvas.clientWidth / 2, v.canvas.clientHeight / 2));
    const g = ray && scene.globe.pick(ray, scene);
    if (!g) return null;
    const c = C.Cartographic.fromCartesian(g);
    return { lon: C.Math.toDegrees(c.longitude), lat: C.Math.toDegrees(c.latitude) };
  });
}

test("minimap click moves the camera; F toggles follow", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("RTSGCS", { exact: true })).toBeVisible();
  // Wait for the viewer to mount with unit entities (HUD count updates before it's ready).
  const gotUnits = await page
    .waitForFunction(() => {
      const v = window.__viewer;
      return !!v && !!v.entities && v.entities.values.length > 0;
    }, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!gotUnits, "no live telemetry (run with backend + mock_drone for the full E2E)");
  await page.waitForTimeout(3000); // let terrain settle so the pick resolves

  const before = await cameraCenter(page);
  const mm = page.locator('div[title="click to move the camera here"]');
  const box = (await mm.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await page.waitForTimeout(1200);
  const after = await cameraCenter(page);
  expect(before && after).toBeTruthy();
  // The camera centre should have shifted meaningfully toward the clicked region.
  const moved = Math.abs(after!.lon - before!.lon) + Math.abs(after!.lat - before!.lat);
  expect(moved).toBeGreaterThan(0.005);

  await page.keyboard.press("f");
  await expect(page.locator("text=follow: on")).toBeVisible();
  await page.keyboard.press("f");
  await expect(page.locator("text=follow: on")).toHaveCount(0);
});
