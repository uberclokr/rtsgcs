// Headless screenshot of the running app for visual verification.
//   node scripts/screenshot.mjs <url> <outfile> [--min-units N] [--settle MS]
// Waits until the HUD reports >= min-units units (so we capture rendered telemetry, not a blank
// globe), lets Cesium tiles settle, then writes a PNG. Uses the already-installed Playwright
// chromium with SwiftShader so WebGL renders without a GPU/display.
import { chromium } from "playwright";

const [, , url, out, ...rest] = process.argv;
if (!url || !out) {
  console.error("usage: node scripts/screenshot.mjs <url> <outfile> [--min-units N] [--settle MS]");
  process.exit(2);
}
const arg = (flag, def) => {
  const i = rest.indexOf(flag);
  return i >= 0 ? Number(rest[i + 1]) : def;
};
const minUnits = arg("--min-units", 0);
const settleMs = arg("--settle", 4000);
const selectMode = (() => {
  const i = rest.indexOf("--select");
  return i >= 0 ? rest[i + 1] : null; // "box" | "all" | null
})();

const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
  ],
});
try {
  // Operation base bootstrap (Slice 21b, ADR-0025): to prove the geolocation→base path deterministically
  // (headless has no real GPS), inject a distinctive fix via a geolocation-granted context. Denver is far
  // from the Oregon-coast default, so the base HUD reading "(geolocation)" at these coords is unambiguous.
  const opGeo = { latitude: 39.7392, longitude: -104.9903 };
  const context =
    selectMode === "operation"
      ? await browser.newContext({
          viewport: { width: 1280, height: 800 },
          geolocation: opGeo,
          permissions: ["geolocation"],
        })
      : await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });

  // Build-and-drop spawn (Slice 7): units only exist once dropped, so the spawn must happen *before*
  // we wait for entities. Open the debug menu (button), queue copters, then click the globe centre
  // to drop them. The orchestrator then streams the units in and the min-units wait below catches
  // them — proving the menu → queue → click-to-drop path renders a unit.
  if (
    selectMode === "spawn" ||
    selectMode === "action-visuals" ||
    selectMode === "radial-menu" ||
    selectMode === "cruise-altitude" ||
    selectMode === "operation"
  ) {
    await page.waitForFunction(() => !!window.__viewer && !!window.__viewer.scene, null, {
      timeout: 45000,
    });
    if (selectMode === "operation") {
      // Prove the geolocation→base handshake before dropping: the base HUD must report the injected
      // Denver fix, sourced from "geolocation". The camera flies there, so the drop below lands at base.
      await page.waitForSelector('[data-testid="operation-source"]', { timeout: 20000 });
      const base = await page.getByTestId("operation-base").innerText();
      console.log(`[operation] base HUD: ${base.replace(/\s+/g, " ").trim()}`);
      if (!/geolocation/.test(base) || !/39\.739/.test(base)) {
        throw new Error(`operation base did not bootstrap from geolocation: ${base}`);
      }
      await page.waitForTimeout(2500); // let the fly-to-base settle before dropping at center
    }
    await page.waitForTimeout(3500); // let terrain tiles stream so getHeight() returns real ground
    await page.getByRole("button", { name: /debug/ }).click();
    await page.getByRole("button", { name: "queue one copter" }).click();
    await page.getByRole("button", { name: "queue one copter" }).click();
    await page.waitForTimeout(300);
    const vp0 = page.viewportSize() ?? { width: 1280, height: 800 };
    await page.mouse.click(vp0.width / 2, vp0.height / 2); // drop the queued units on the globe
    await page.waitForTimeout(1800);
  } else if (selectMode === "glyphs") {
    // Attitude-glyph flow (Slice 14, ADR-0024): drop one copter (X-frame) and one fixed-wing (dart)
    // so both glyph shapes appear, then launch + Move them so a unit banks into a turn — proving the
    // glyph orients by attitude, not just heading. Drop each class at a separate point so they don't
    // overlap.
    await page.waitForFunction(() => !!window.__viewer && !!window.__viewer.scene, null, {
      timeout: 45000,
    });
    // Wait until terrain tiles under the drop points have actually streamed in — the drop's
    // scene.globe.pick() returns null until then, silently spawning nothing (headless flakiness).
    const vpG = page.viewportSize() ?? { width: 1280, height: 800 };
    await page.waitForFunction(
      () => {
        const v = window.__viewer,
          C = window.Cesium;
        if (!v || !C) return false;
        const c = v.scene.camera.positionCartographic;
        return v.scene.globe.getHeight(c) != null;
      },
      null,
      { timeout: 45000 },
    );
    await page.waitForTimeout(2500);
    await page.getByRole("button", { name: /debug/ }).click();
    await page.getByRole("button", { name: "queue one copter" }).click();
    await page.waitForTimeout(150);
    await page.mouse.click(vpG.width * 0.42, vpG.height * 0.5); // drop the copter
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "queue one plane" }).click();
    await page.waitForTimeout(150);
    await page.mouse.click(vpG.width * 0.58, vpG.height * 0.5); // drop the fixed-wing
    await page.waitForTimeout(2200);
  }

  // Mixed-class spawn (Slices 16-18, ADR-0012/0019): drop one of each vehicle class at separate
  // points so a copter (X-frame), plane + quadplane (darts) and rover all render together — proving
  // the per-class spawn/glyph path. Each class drops at its own globe point to avoid overlap.
  if (selectMode === "spawn-mixed") {
    await page.waitForFunction(() => !!window.__viewer && !!window.__viewer.scene, null, {
      timeout: 45000,
    });
    await page.waitForFunction(
      () => {
        const v = window.__viewer;
        if (!v) return false;
        const c = v.scene.camera.positionCartographic;
        return v.scene.globe.getHeight(c) != null;
      },
      null,
      { timeout: 45000 },
    );
    await page.waitForTimeout(2500);
    await page.getByRole("button", { name: /debug/ }).click();
    const vpM = page.viewportSize() ?? { width: 1280, height: 800 };
    const drops = [
      ["copter", 0.4, 0.45],
      ["plane", 0.6, 0.45],
      ["quadplane", 0.4, 0.6],
      ["rover", 0.6, 0.6],
    ];
    for (const [cls, fx, fy] of drops) {
      await page.getByRole("button", { name: `queue one ${cls}` }).click();
      await page.waitForTimeout(150);
      await page.mouse.click(vpM.width * fx, vpM.height * fy);
      await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(2000);
  }

  // Size-aware group pathing (Slice 20, ADR-0018): drop several copters, launch them, Move the whole
  // group a long leg, then capture mid-transit. Each unit climbs to its own distinct altitude layer
  // and holds it across the translation, so a low-pitch frame shows the group stacked at staggered
  // heights — the vertical separation that guarantees no collision (no reactive avoidance).
  if (selectMode === "group-layers") {
    await page.waitForFunction(() => !!window.__viewer && !!window.__viewer.scene, null, {
      timeout: 45000,
    });
    await page.waitForTimeout(3500); // terrain tiles -> getHeight() returns real ground for the drop
    await page.getByRole("button", { name: /debug/ }).click();
    const queueBtn = page.getByRole("button", { name: "queue one copter" });
    for (let i = 0; i < 5; i++) {
      await queueBtn.click();
      await page.waitForTimeout(120);
    }
    const vpL = page.viewportSize() ?? { width: 1280, height: 800 };
    await page.mouse.click(vpL.width / 2, vpL.height * 0.62); // drop the group, low in the view
    await page.waitForTimeout(2200);
  }

  // In-flight spawn (Slice 9, ADR-0016): queue units, then hold-drag *up* on the globe to raise the
  // altitude selector and release — the units spawn aloft, armed and holding. Dragging up ~300 px
  // maps (at 2.5 px/m) past the 120 m ceiling, so the clamp pins it to DRONE_MAX_HEIGHT. The proof is
  // an airborne unit rendered well above the terrain, verified below by reading its AGL off telemetry.
  if (selectMode === "spawn-inflight") {
    await page.waitForFunction(() => !!window.__viewer && !!window.__viewer.scene, null, {
      timeout: 45000,
    });
    await page.waitForTimeout(3500); // let terrain tiles stream so getHeight() returns real ground
    await page.getByRole("button", { name: /debug/ }).click();
    await page.getByRole("button", { name: "queue one copter" }).click();
    await page.waitForTimeout(300);
    const vp0 = page.viewportSize() ?? { width: 1280, height: 800 };
    const cx = vp0.width / 2;
    const cy = vp0.height / 2 + 120; // press low so there's room to drag up
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 100, { steps: 8 });
    await page.mouse.move(cx, cy - 300, { steps: 12 }); // drag up past the AGL ceiling
    await page.waitForTimeout(200);
    await page.mouse.up(); // release -> in-flight spawn at clamped AGL
    await page.waitForTimeout(2000);
  }

  // Keybinds submenu (Slice 11, #12): open the debug menu, drop one unit so the entity-wait passes,
  // then click a keybind (Stop) to enter capture mode — the screenshot proves the rebind UI renders
  // (the action list with current keys + the "press a key…" capture state).
  if (selectMode === "keybinds") {
    await page.waitForFunction(() => !!window.__viewer && !!window.__viewer.scene, null, {
      timeout: 45000,
    });
    await page.waitForTimeout(3500);
    await page.getByRole("button", { name: /debug/ }).click();
    await page.getByRole("button", { name: "queue one copter" }).click();
    const vpK = page.viewportSize() ?? { width: 1280, height: 800 };
    await page.mouse.click(vpK.width / 2, vpK.height / 2); // drop one so >= 1 entity renders
    await page.waitForTimeout(1500);
    // Report the bound keys the UI shows, then enter capture on Stop for the screenshot.
    const keysShown = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="keybind-"]')]
        .filter((el) => el.getAttribute("data-testid") !== "keybind-error")
        .map((el) => `${el.getAttribute("data-testid")}=${el.textContent}`),
    );
    console.log(`keybinds shown: ${JSON.stringify(keysShown)}`);
    await page.getByTestId("keybind-stop").click(); // -> "press a key…" capture state
    await page.waitForTimeout(400);
    const capturing = await page.evaluate(
      () => document.querySelector('[data-testid="keybind-stop"]')?.textContent ?? null,
    );
    console.log(`keybind-stop capture state: ${capturing}`);
  }

  // Wait for the globe itself to be ready with the expected entities (not just the HUD count,
  // which updates before the dynamically-imported CesiumViewer finishes mounting).
  await page.waitForFunction(
    (n) => {
      const v = window.__viewer;
      return !!v && !!v.entities && v.entities.values.length >= n;
    },
    Math.max(1, minUnits),
    { timeout: 45000 },
  );
  // Frame the actual units (the fixed start camera may not include them).
  // Jump the camera to frame the units (instant, deterministic in headless).
  const frame = async () =>
    page.evaluate(() => {
      const v = window.__viewer,
        C = window.Cesium;
      if (!v || !C) return;
      const now = C.JulianDate.now();
      const pts = v.entities.values
        .map((e) => e.position && e.position.getValue(now))
        .filter(Boolean);
      if (!pts.length) return;
      const sphere = C.BoundingSphere.fromPoints(pts);
      const range = Math.max(1500, sphere.radius * 4);
      v.camera.flyToBoundingSphere(sphere, {
        duration: 0,
        offset: new C.HeadingPitchRange(0, -0.6, range),
      });
    });
  await frame();

  const diag = await page.evaluate(() => {
    const v = window.__viewer;
    return {
      hasViewer: !!v,
      entityCount: v ? v.entities.values.length : -1,
      firstEntityHasPosition: v && v.entities.values[0] ? !!v.entities.values[0].position : null,
    };
  });
  console.log("diag:", JSON.stringify(diag));

  await page.waitForTimeout(settleMs); // let Cesium terrain/imagery tiles load

  // Optionally drive interaction so the capture proves the feature.
  const vp = page.viewportSize() ?? { width: 1280, height: 800 };
  const boxSelectAll = async () => {
    await page.mouse.move(60, 120);
    await page.mouse.down();
    await page.mouse.move(vp.width / 2, vp.height / 2, { steps: 6 });
    await page.mouse.move(vp.width - 60, vp.height - 60, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(800);
  };
  const hud = async () => await page.locator("body").innerText();
  if (selectMode === "box") {
    await boxSelectAll();
  } else if (selectMode === "all") {
    await page.keyboard.press("Control+a");
    await page.waitForTimeout(500);
  } else if (selectMode === "groups") {
    // Control-group key flow (Slice 4): select all -> Ctrl+1 assign -> Escape -> 1 recall.
    await boxSelectAll();
    const afterSelect = (await hud()).match(/selected:\s*\d+/)?.[0];
    await page.keyboard.down("Control");
    await page.keyboard.press("Digit1");
    await page.keyboard.up("Control");
    await page.waitForTimeout(300);
    const afterAssign = (await hud()).match(/groups:\s*[\d,]+/)?.[0] ?? "groups: (none)";
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const afterEscape = (await hud()).match(/selected:\s*\d+/)?.[0];
    await page.keyboard.press("Digit1"); // recall group 1
    await page.waitForTimeout(400);
    const afterRecall = (await hud()).match(/selected:\s*\d+/)?.[0];
    console.log(
      `groups flow: ${afterSelect} -> assign(${afterAssign}) -> escape(${afterEscape}) -> recall(${afterRecall})`,
    );
  } else if (selectMode === "rtl") {
    // Verb key flow (Slice 4): launch all, wait airborne, select all, press R -> RTL.
    await boxSelectAll();
    await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtn = page.getByRole("button", { name: "Launch" });
    if (await launchBtn.count()) await launchBtn.click();
    await page.waitForTimeout(7000); // climb to airborne
    await boxSelectAll();
    await page.keyboard.press("r"); // RTL the selection
    await page.waitForTimeout(600); // capture mid-return, while the rtl order is still active
  } else if (selectMode === "chain") {
    // Waypoint-chain flow (Slice 5): launch, then shift-right-click several points to queue a path.
    await boxSelectAll();
    await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtn = page.getByRole("button", { name: "Launch" });
    if (await launchBtn.count()) await launchBtn.click();
    await page.waitForTimeout(7000); // climb to airborne
    await boxSelectAll();
    // shift+right-click destinations near the screen edges (far from the units, so the chain stays
    // in flight) -> a queued path drawn on the globe.
    for (const [fx, fy] of [[0.82, 0.45], [0.85, 0.72], [0.2, 0.78]]) {
      await page.keyboard.down("Shift");
      await page.mouse.click(vp.width * fx, vp.height * fy, { button: "right" });
      await page.keyboard.up("Shift");
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(600);
  } else if (selectMode === "action-visuals") {
    // Slice-15 action visuals: launch, then issue a multi-waypoint chain so the renderer draws the
    // dashed destination path + animated marker, plus the per-waypoint dots. Captures both the chain
    // case and (because the chain's last leg is the destination) the marker.
    await boxSelectAll();
    await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtn = page.getByRole("button", { name: "Launch" });
    if (await launchBtn.count()) await launchBtn.click();
    await page.waitForTimeout(7000); // climb to airborne
    await boxSelectAll();
    // queue a path of waypoints far from the units, so the chain stays in flight while we capture
    for (const [fx, fy] of [[0.8, 0.4], [0.85, 0.7], [0.25, 0.78]]) {
      await page.keyboard.down("Shift");
      await page.mouse.click(vp.width * fx, vp.height * fy, { button: "right" });
      await page.keyboard.up("Shift");
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(900); // let the appear pulse settle into the steady marker
  } else if (selectMode === "camera") {
    // RTS camera flow (Slice 6): pan with WASD, navigate via the minimap, toggle follow-selected.
    const centerLL = () =>
      page.evaluate(() => {
        const v = window.__viewer,
          C = window.Cesium;
        const ray = v.camera.getPickRay(
          new C.Cartesian2(v.canvas.clientWidth / 2, v.canvas.clientHeight / 2),
        );
        const g = ray && v.scene.globe.pick(ray, v.scene);
        if (!g) return null;
        const c = C.Cartographic.fromCartesian(g);
        return { lon: +C.Math.toDegrees(c.longitude).toFixed(5), lat: +C.Math.toDegrees(c.latitude).toFixed(5) };
      });
    const a = await centerLL();
    await page.keyboard.down("d"); // pan east
    await page.waitForTimeout(700);
    await page.keyboard.up("d");
    await page.waitForTimeout(300);
    const b = await centerLL();
    console.log(`pan(D): ${JSON.stringify(a)} -> ${JSON.stringify(b)} dLon=${(b.lon - a.lon).toFixed(5)}`);

    const mm = await page.evaluate(() => {
      const el = [...document.querySelectorAll("div")].find(
        (d) => d.title === "click to move the camera here",
      );
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    });
    if (mm) {
      await page.mouse.click(mm.x + mm.w * 0.22, mm.y + mm.h * 0.22); // NW of the region
      await page.waitForTimeout(1000);
    }
    const c = await centerLL();
    console.log(`minimap-click: -> ${JSON.stringify(c)}`);

    await page.keyboard.press("Control+a");
    await page.keyboard.press("f"); // follow-selected on
    await page.waitForTimeout(900);
    console.log(`follow HUD on: ${(await hud()).includes("follow: on")}`);
  } else if (selectMode === "glyphs") {
    // Launch both units, let them climb, then Move them across the view so they bank into the turn —
    // the attitude glyph should visibly roll/pitch (not just translate). Capture mid-turn.
    await boxSelectAll();
    await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtn = page.getByRole("button", { name: "Launch" });
    if (await launchBtn.count()) await launchBtn.click();
    await page.waitForTimeout(7000); // climb to airborne
    await boxSelectAll();
    await page.mouse.click(vp.width * 0.35, vp.height * 0.32, { button: "right" }); // modest move -> banking turn
    await page.waitForTimeout(600); // capture mid-turn while units are banked
    // Zoom in tight on the units so the X-frame/dart glyphs (and their bank) are clearly resolvable —
    // the default 1500 m framing is far too far to read a ~18 m glyph. Frame both at a low pitch.
    await page.evaluate(() => {
      const v = window.__viewer,
        C = window.Cesium;
      const now = C.JulianDate.now();
      const pts = (v.entities.values || [])
        .filter((e) => typeof e.id === "string" && e.id.startsWith("unit-"))
        .map((e) => e.position && e.position.getValue(now))
        .filter(Boolean);
      if (!pts.length) return;
      const sphere = C.BoundingSphere.fromPoints(pts);
      v.camera.flyToBoundingSphere(sphere, {
        duration: 0,
        offset: new C.HeadingPitchRange(C.Math.toRadians(30), C.Math.toRadians(-25), Math.max(90, sphere.radius * 2.2)),
      });
    });
    await page.waitForTimeout(800);
  } else if (selectMode === "radial-menu") {
    // Radial order menu (Slice 13, ADR-0020): select the units, then right-click-HOLD over empty
    // terrain so the radial action menu is raised in the captured frame. We press the right button
    // and wait past the hold threshold (250 ms) WITHOUT releasing, so the menu (Move-here /
    // Loiter-here / Focus-POI for empty terrain) stays on screen for the screenshot.
    await boxSelectAll();
    const selN = (await hud()).match(/selected:\s*\d+/)?.[0];
    // hold the right button at a point offset from centre (empty terrain, not on a unit glyph)
    const hx = vp.width * 0.5;
    const hy = vp.height * 0.62;
    await page.mouse.move(hx, hy);
    await page.mouse.down({ button: "right" });
    await page.waitForTimeout(450); // exceed HOLD_MS -> menu raises
    // nudge so the hold-poll/move handler highlights an option (the one pointed at)
    await page.mouse.move(hx, hy - 70, { steps: 4 }); // point up toward "Move-here"
    await page.waitForTimeout(300);
    const menuVisible = await page.evaluate(
      () => !!document.querySelector('[data-testid="radial-menu"]'),
    );
    const menuOpts = await page.evaluate(() =>
      [...document.querySelectorAll("[data-radial-option]")].map((e) => e.getAttribute("data-radial-option")),
    );
    console.log(`radial-menu: ${selN} menuVisible=${menuVisible} options=${JSON.stringify(menuOpts)}`);
    // screenshot is taken below while the button is still held (menu on screen). Release after.
  } else if (selectMode === "launch") {
    await boxSelectAll();
    // right-click a destination -> grounded prompt -> Launch
    await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtn = page.getByRole("button", { name: "Launch" });
    if (await launchBtn.count()) await launchBtn.click();
    await page.waitForTimeout(6500); // let units climb to airborne
    // now airborne: a Move flies them (no prompt)
    await page.mouse.click(vp.width * 0.72, vp.height * 0.3, { button: "right" });
    await page.waitForTimeout(3500);
  } else if (selectMode === "dynamics") {
    // Profile-driven dynamics (Slice 8): spawn already dropped units; launch them, send a Move, then
    // sample each unit's globe position twice ~1.5 s apart and log the measured ground speed. Motion
    // is temporal and won't freeze in one frame, so this prints the proof to the log instead.
    await boxSelectAll();
    await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtn = page.getByRole("button", { name: "Launch" });
    if (await launchBtn.count()) await launchBtn.click();
    await page.waitForTimeout(7000); // climb to airborne
    await page.mouse.click(vp.width * 0.78, vp.height * 0.25, { button: "right" }); // a long Move leg
    await page.waitForTimeout(1500); // let them reach cruise

    const sampleCarto = async () =>
      page.evaluate(() => {
        const v = window.__viewer,
          C = window.Cesium;
        const now = C.JulianDate.now();
        return (v?.entities.values ?? [])
          .filter((e) => typeof e.id === "string" && e.id.startsWith("unit-") && e.position)
          .map((e) => {
            const p = e.position.getValue(now);
            if (!p) return null;
            const c = C.Cartographic.fromCartesian(p);
            return { id: e.id, lat: C.Math.toDegrees(c.latitude), lon: C.Math.toDegrees(c.longitude) };
          })
          .filter(Boolean);
      });
    const a = await sampleCarto();
    const dtMs = 1500;
    await page.waitForTimeout(dtMs);
    const b = await sampleCarto();
    const M_PER_DEG = 111320;
    const speeds = a.map((s0) => {
      const s1 = b.find((x) => x.id === s0.id);
      if (!s1) return null;
      const dlat = (s1.lat - s0.lat) * M_PER_DEG;
      const dlon = (s1.lon - s0.lon) * M_PER_DEG * Math.cos((s0.lat * Math.PI) / 180);
      return { id: s0.id, mps: Math.hypot(dlat, dlon) / (dtMs / 1000) };
    });
    console.log("measured ground speeds (m/s):", JSON.stringify(speeds));
  } else if (selectMode === "group-layers") {
    // Box-select the dropped group, Launch, then Move them a long leg and capture mid-transit so the
    // per-unit altitude layers (climb-hold-descend, ADR-0018) read as staggered heights.
    await boxSelectAll();
    await page.mouse.click(vp.width / 2, vp.height * 0.62, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtn = page.getByRole("button", { name: "Launch" });
    if (await launchBtn.count()) await launchBtn.click();
    await page.waitForTimeout(7000); // climb to airborne
    await boxSelectAll(); // re-select (selection may clear after launch)
    await page.mouse.click(vp.width * 0.78, vp.height * 0.22, { button: "right" }); // long Move leg
    await page.waitForTimeout(1600); // early-transit: units still climbing to their distinct layers
    // Frame the group from a low pitch so the vertical stacking is visible, not a top-down wash.
    await page.evaluate(() => {
      const v = window.__viewer,
        C = window.Cesium;
      if (!v || !C) return;
      const now = C.JulianDate.now();
      const pts = v.entities.values
        .filter((e) => typeof e.id === "string" && e.id.startsWith("unit-") && e.position)
        .map((e) => e.position.getValue(now))
        .filter(Boolean);
      if (!pts.length) return;
      const sphere = C.BoundingSphere.fromPoints(pts);
      const range = Math.max(500, sphere.radius * 3.5);
      v.camera.flyToBoundingSphere(sphere, {
        duration: 0,
        offset: new C.HeadingPitchRange(0, -0.1, range), // shallow pitch -> read the height stagger
      });
    });
    await page.waitForTimeout(1500);
    // Log each unit's height above the terrain beneath it — distinct AGLs prove the layer separation.
    const aglByUnit = await page.evaluate(() => {
      const v = window.__viewer,
        C = window.Cesium;
      if (!v || !C) return [];
      const now = C.JulianDate.now();
      return v.entities.values
        .filter((e) => typeof e.id === "string" && e.id.startsWith("unit-") && e.position)
        .map((e) => {
          const p = e.position.getValue(now);
          if (!p) return null;
          const c = C.Cartographic.fromCartesian(p);
          const ground = v.scene.globe.getHeight(c);
          return { id: e.id, agl: ground != null ? +(c.height - ground).toFixed(1) : null };
        })
        .filter(Boolean);
    });
    console.log("group-layers transit AGL:", JSON.stringify(aglByUnit));
  } else if (selectMode === "cruise-altitude") {
    // Cruise altitude (Slice 12, CONTEXT.md): select the units so the cyan cruise-AGL HUD appears,
    // drag the slider to a chosen AGL, then tap-right-click a Move and confirm the units fly TO that
    // AGL (not the old 30 m default). Reads the HUD readout and the per-unit AGL off telemetry.
    await boxSelectAll();
    await page.waitForTimeout(300);
    // The HUD only shows with a selection. Set the slider to a distinctive value (80 m) via the DOM
    // (range inputs don't drag deterministically headless): set value + dispatch input.
    const TARGET_AGL = 80;
    await page.evaluate((agl) => {
      const el = document.querySelector('input[aria-label="cruise altitude (m AGL)"]');
      if (!el) return;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(el, String(agl));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, TARGET_AGL);
    await page.waitForTimeout(300);
    const readout = await page.evaluate(
      () => document.querySelector('[data-testid="cruise-readout"]')?.textContent ?? null,
    );
    console.log(`cruise HUD readout after slider set: ${readout}`);
    // tap right-click a destination -> grounded prompt -> Launch (climbs to the cruise AGL)
    await page.mouse.click(vp.width / 2, vp.height / 2, { button: "right" });
    await page.waitForTimeout(400);
    const launchBtnC = page.getByRole("button", { name: "Launch" });
    if (await launchBtnC.count()) await launchBtnC.click();
    await page.waitForTimeout(7000); // climb to the chosen cruise AGL
    // airborne now: a tap-Move flies them to the cruise AGL (no prompt)
    await page.mouse.click(vp.width * 0.66, vp.height * 0.34, { button: "right" });
    await page.waitForTimeout(5000); // let them reach cruise altitude
    const cruiseAgl = await page.evaluate(() => {
      const v = window.__viewer,
        C = window.Cesium;
      if (!v || !C) return [];
      const now = C.JulianDate.now();
      return v.entities.values
        .filter((e) => typeof e.id === "string" && e.id.startsWith("unit-") && e.position)
        .map((e) => {
          const p = e.position.getValue(now);
          if (!p) return null;
          const c = C.Cartographic.fromCartesian(p);
          const ground = v.scene.globe.getHeight(c);
          return { id: e.id, agl: ground != null ? +(c.height - ground).toFixed(1) : null };
        })
        .filter(Boolean);
    });
    console.log("cruise-altitude AGL (target ~80):", JSON.stringify(cruiseAgl));
  }
  if (selectMode) {
    const sel = (await page.locator("body").innerText()).match(/selected:\s*\d+/)?.[0] ?? "selected: ?";
    console.log(`after select(${selectMode}): ${sel}`);
    // glyphs / group-layers set their own purpose-built camera (tight glyph close-up; low-pitch
    // height stagger) — don't reset those to the wide top-down default framing here.
    if (selectMode !== "glyphs" && selectMode !== "group-layers") {
      await frame(); // re-frame final positions (units may have moved)
      await page.waitForTimeout(1200);
    }
  }

  // Dump unit label texts (newlines flattened) so order/lifecycle status is verifiable from logs
  // even when on-globe labels overlap in a screenshot.
  const labels = await page.evaluate(() =>
    (window.__viewer?.entities.values ?? [])
      .filter((e) => e.label && e.id?.startsWith?.("unit-"))
      .map((e) => e.label.text.getValue?.()?.replace(/\n/g, " | ")),
  );
  console.log("labels:", JSON.stringify(labels));

  // Slice 9 proof: report each unit's height above the terrain directly beneath it. An in-flight
  // spawn must read well above 0 (airborne); a ground spawn reads ~0.
  if (selectMode === "spawn-inflight") {
    const aglByUnit = await page.evaluate(() => {
      const v = window.__viewer,
        C = window.Cesium;
      if (!v || !C) return [];
      const now = C.JulianDate.now();
      return v.entities.values
        .filter((e) => typeof e.id === "string" && e.id.startsWith("unit-") && e.position)
        .map((e) => {
          const p = e.position.getValue(now);
          if (!p) return null;
          const c = C.Cartographic.fromCartesian(p);
          const ground = v.scene.globe.getHeight(c);
          return {
            id: e.id,
            agl: ground != null ? +(c.height - ground).toFixed(1) : null,
          };
        })
        .filter(Boolean);
    });
    console.log("in-flight AGL:", JSON.stringify(aglByUnit));
  }
  const chainCount = await page.evaluate(
    () =>
      (window.__viewer?.entities.values ?? []).filter(
        (e) => typeof e.id === "string" && e.id.startsWith("chain-"),
      ).length,
  );
  console.log("chain entities:", chainCount);
  const actionVisuals = await page.evaluate(() => {
    const vals = window.__viewer?.entities.values ?? [];
    const ids = (p) => vals.filter((e) => typeof e.id === "string" && e.id.startsWith(p)).length;
    return { markers: ids("action-marker-"), lines: ids("action-line-") };
  });
  console.log("action visuals:", JSON.stringify(actionVisuals));

  await page.screenshot({ path: out });

  const unitsText = (await page.locator("body").innerText()).match(/units:\s*\d+/)?.[0] ?? "units: ?";
  console.log(`screenshot written: ${out} (${unitsText})`);
  if (errors.length) console.log(`page errors (${errors.length}):\n  ` + errors.slice(0, 5).join("\n  "));
} finally {
  await browser.close();
}
