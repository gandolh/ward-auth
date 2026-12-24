import preset from "./vendor/house-style/knip.json" with { type: "json" };

export default {
  ...preset,
  ignoreWorkspaces: ["docs"],
  workspaces: {
    ".": {
      entry: ["scripts/*.{js,mjs,ts}", "infrastructure/local/*.mjs"],
      // Only the `overrides` entry reads it: it sends the docs build's domutils to vendor/domutils-compat.
      ignoreDependencies: ["domutils"],
    },
    "shared-library": { entry: ["src/index.ts", "src/react/index.ts"] },
  },
};
