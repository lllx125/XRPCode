import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

// One ESLint config for every package (specs/site.md -> "Workspace skeleton").
export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/build/**",
      "**/dist/**",
      "**/.react-router/**",
      "**/.vercel/**",
      "**/.source/**",
      "web/public/**",
      "web/src/vendor/**",
      "XRPCode/**",
      "assets-src/**",
      "tmp/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // `_`-prefixed names mark intentionally unused parameters / destructured fields.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" },
      ],
    },
  },
  {
    // Ported from XRPWeb with minimal changes (specs/coding-panel.md): keep its @ts-nocheck.
    files: ["web/src/coding/monaco/**"],
    rules: { "@typescript-eslint/ban-ts-comment": "off", "@typescript-eslint/no-unused-vars": "off", "no-useless-assignment": "off" },
  },
  {
    files: ["web/src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
  },
  {
    // Tests mock loosely typed modules; `any` and `_`-prefixed unused names are fine there.
    files: ["tests/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["**/*.{js,mjs}", "*.config.ts", "web/*.ts", "web/vite-plugins/**", "tests/**"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
