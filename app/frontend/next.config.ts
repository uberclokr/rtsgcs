import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cesium ships its static assets (Workers, Assets, Widgets) separately; they are copied to
  // public/cesium by scripts/copy-cesium.mjs (postinstall) and served via window.CESIUM_BASE_URL.
};

export default nextConfig;
