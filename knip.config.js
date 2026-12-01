import preset from "./vendor/house-style/knip.json" with { type: "json" };

export default {
  ...preset,
  ignoreWorkspaces: ["docs"],
  workspaces: {
    ".": { entry: ["scripts/*.{js,mjs,ts}", "infrastructure/local/*.mjs"] },
    "shared-library": { entry: ["src/index.ts", "src/react/index.ts"] },
  },
};
