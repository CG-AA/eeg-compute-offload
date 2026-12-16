// Import boundaries between sub-categories are part of the contract (docs/GRAND_PLAN.md).
// A category may import only the categories listed for it, and only through their index.ts.
import tseslint from "typescript-eslint";

const ORDER = ["contracts", "foundation", "target", "machine", "experiment", "viewer"];
const MAY_USE = {
  contracts: [],
  foundation: ["contracts"],
  target: ["contracts", "foundation"],
  machine: ["contracts", "foundation", "target"],
  experiment: ["contracts", "foundation", "target", "machine"],
  viewer: ["contracts", "foundation", "target", "machine", "experiment"],
};

// Another category is always reached by going up at least one directory.
const UP = ["../", "../../", "../../../", "../../../../"];

const zones = ORDER.map((cat) => {
  const forbidden = ORDER.filter((c) => c !== cat && !MAY_USE[cat].includes(c));
  const patterns = [];
  if (forbidden.length) {
    patterns.push({
      group: forbidden.flatMap((c) => UP.flatMap((up) => [`${up}${c}`, `${up}${c}/**`])),
      message: `'${cat}' may not import from this category (see docs/GRAND_PLAN.md).`,
    });
  }
  const deep = MAY_USE[cat].filter((c) => c !== "contracts");
  if (deep.length) {
    patterns.push({
      group: deep.flatMap((c) => UP.flatMap((up) => [`${up}${c}/**`, `!${up}${c}/index`, `!${up}${c}/index.ts`])),
      message: "Import other categories only through their index.ts.",
    });
  }
  return {
    files: [`src/${cat}/**/*.ts`],
    rules: patterns.length ? { "no-restricted-imports": ["error", { patterns }] } : {},
  };
});

export default tseslint.config(
  { ignores: ["dist", "node_modules", "e2e/.results", "oracle"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  ...zones,
);
