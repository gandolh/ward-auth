import { houseStyle } from "./vendor/house-style/eslint.config.js";

export default [
  ...houseStyle({
    root: import.meta.dirname,
    web: ["ui/src", "shared-library/src/react"],
    tailwind: { css: "ui/src/styles/index.css", order: true },
    playwright: ["ui/e2e/**", "ui/playwright.config.ts"],
    server: "api/src",
    scripts: ["scripts", "shared-library/scripts", "infrastructure/local"],
    console: [
      "api/src/config.ts",
      "api/src/tokens/keys.ts",
      "api/src/db/migrations/20261119000000-username-skeleton.ts",
      "api/src/oidc/client-keygen.ts",
      "shared-library/src/store/migrations.ts",
    ],
    assertFunctionNames: ["expect", "expectTypeOf", "expectRefused"],
    ignores: ["docs/**", "shared-library/.scratch/**"],
  }),
  {
    name: "ward/library-process-env-exceptions",
    files: ["shared-library/src/fastify/plugin.ts", "shared-library/src/ward/client.ts"],
    rules: { "n/no-process-env": "off" },
  },
];
