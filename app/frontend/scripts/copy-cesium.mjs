// Copies Cesium's static runtime assets into public/cesium so they can be served via
// window.CESIUM_BASE_URL = '/cesium/'. Runs on postinstall. Idempotent.
import { cp, mkdir, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// scripts/ -> project root (app/frontend)
const root = fileURLToPath(new URL("..", import.meta.url));
const src = `${root}/node_modules/cesium/Build/Cesium`;
const dest = `${root}/public/cesium`;

try {
  await access(src);
} catch {
  console.warn("[copy-cesium] cesium build not found yet; skipping (will run after install).");
  process.exit(0);
}

await mkdir(dest, { recursive: true });
await cp(src, dest, { recursive: true });
console.log(`[copy-cesium] copied ${src} -> ${dest}`);
