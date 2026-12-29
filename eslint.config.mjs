import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import nexus from "./eslint-rules/index.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Mistakes that were made here before (docs/regression-guards.md). Old places are counted in eslint-suppressions.json.
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { nexus },
    rules: {
      "nexus/business-date": "error",
      "nexus/public-error": "error",
      "nexus/checked-write": "error",
      // Short reference lists of the system itself: they do not grow with the business.
      "nexus/whole-list": ["error", { small: ["app_roles", "currencies", "document_types", "integrations", "inventory_loss_reasons", "order_prefixes", "permissions", "profiles", "routes", "warehouses"] }],
      "nexus/form-keeps-input": "error",
      "nexus/live-file-list": "error",
      "nexus/request-origin": "error",
      "no-restricted-imports": ["error", {
        paths: [
          { name: "next/font/google", message: "Сборка скачивает шрифт из сети и падает без неё: шрифты лежат в проекте." },
          { name: "pdf-parse", message: "PDF читается только в отдельном потоке: src/lib/document-extraction/pdf-text.ts." },
        ],
      }],
    },
  },
  // The one place that decides which addresses are ours.
  { files: ["src/lib/auth/redirect.ts"], rules: { "nexus/request-origin": "off" } },
  { files: ["scripts/**", "tests/**"], plugins: { nexus }, rules: { "nexus/no-fixed-wait": "error" } },
  // These run against a real Supabase, whose clock is UTC (the SQL tests set the zone of their session themselves).
  { files: ["tests/pilot/**", "tests/recovery/**", "scripts/test-historical*.mjs"], rules: { "no-restricted-syntax": ["error", ...["Literal[value=/\\bcurrent_date\\b/i]", "TemplateElement[value.raw=/\\bcurrent_date\\b/i]"].map(selector => ({ selector, message: "current_date здесь — дата по UTC: ночью это вчера. Используйте private.business_today()." }))] } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "node_modules*/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
