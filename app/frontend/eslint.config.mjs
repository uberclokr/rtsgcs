import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    ".next-vc/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "public/cesium/**",
  ]),
]);

export default eslintConfig;
