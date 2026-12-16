// Code scanning for server/ (#234), in place of CodeQL (paid on private repos): ESLint runs only the
// eslint-plugin-security rules here; oxlint does general linting. TypeScript is parsed the way Node runs
// it: types are stripped to whitespace (node:module stripTypeScriptTypes), so lines and columns match.
import { stripTypeScriptTypes } from "node:module";
import * as espree from "espree";
import security from "eslint-plugin-security";

const strippedTypeScript = {
  meta: { name: "strip-types" },
  parse: (code, options) => espree.parse(stripTypeScriptTypes(code), options),
};

export default [
  { ignores: ["**/*.test.ts"] },
  {
    files: ["server/**/*.ts"],
    languageOptions: { parser: strippedTypeScript, ecmaVersion: "latest", sourceType: "module" },
    plugins: { security },
    rules: {
      // Every security rule fails the build...
      ...Object.fromEntries(Object.keys(security.rules).map((rule) => [`security/${rule}`, "error"])),
      // ...except the heuristic ones, which flag most dynamic keys, file paths and regexes in the server. They
      // stay warnings (annotated on the PR for review). The 13 regexes flagged on main were reviewed (docs/ci.md).
      "security/detect-object-injection": "warn",
      "security/detect-non-literal-fs-filename": "warn",
      "security/detect-unsafe-regex": "warn",
      "security/detect-non-literal-regexp": "warn",
    },
  },
];
