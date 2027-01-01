import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: [".claude/**", "dist", ".wrangler", "node_modules", "playwright-report", "test-results", "worker-configuration.d.ts", "landing/**", "motion/**", "scrollcraft/**", "src/lib/scrollcraft/scrollcraft.js"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
);
