import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Capacitor/Gradle build output (generated, not our source).
    "android/**",
  ]),
  {
    // Landing-page marketing copy (src/content/marketing) is fictional demo
    // content. It must never reach a clinical, portal or API path: only the
    // landing components may import it.
    files: ["src/app/**", "src/lib/**", "src/components/**"],
    ignores: ["src/components/landing/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/content/marketing", "@/content/marketing/*", "**/content/marketing", "**/content/marketing/*"],
              message: "Marketing demo content is for src/components/landing only; never use it as patient or app data.",
            },
          ],
        },
      ],
    },
  },
  {
    // Raw SQL is built only in src/lib/sqlSafe.ts: elsewhere Prisma.raw takes a plain string literal (no variable, no
    // template with \${…}), and the $…RawUnsafe calls aren't used. Values are bound parameters; identifiers use sqlIdent.
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/lib/sqlSafe.ts", "src/**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.object.name='Prisma'][callee.property.name='raw'] > :not(Literal, TemplateLiteral[expressions.length=0]).arguments",
          message: "Prisma.raw only with a plain string literal. Bind values as parameters (sqlEnum for enums) and use sqlIdent for identifiers (src/lib/sqlSafe.ts).",
        },
        {
          selector: "MemberExpression[property.name=/^\\$(queryRawUnsafe|executeRawUnsafe)$/]",
          message: "No $queryRawUnsafe/$executeRawUnsafe in application code: use Prisma.sql with bound parameters.",
        },
      ],
    },
  },
  {
    // Allow the conventional `_name` marker for deliberately unused params.
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
]);

export default eslintConfig;
