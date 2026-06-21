import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cesium ships its static assets (Workers, Assets, Widgets) separately; they are copied to
  // public/cesium by scripts/copy-cesium.mjs (postinstall) and served via window.CESIUM_BASE_URL.

  // Isolatable build dir so a second instance (e.g. visual-check) doesn't fight the dev-server
  // lock under .next/. Override with NEXT_DIST_DIR.
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
