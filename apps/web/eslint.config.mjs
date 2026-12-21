// Logical properties only (RTL-ready): ban physical spacing/position utilities in className.
import tsParser from "@typescript-eslint/parser";
const PHYSICAL = "(^|\\s|:)-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r|text-left|text-right)-";
export default [
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts"] },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
      "no-restricted-syntax": ["error",
        { selector: `JSXAttribute[name.name='className'] Literal[value=/${PHYSICAL}/]`, message: "Use logical utilities (ms-/me-/ps-/pe-/start-/end-/text-start) instead of physical ones." },
        { selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=/${PHYSICAL}/]`, message: "Use logical utilities (ms-/me-/ps-/pe-/start-/end-/text-start) instead of physical ones." },
        { selector: `CallExpression[callee.name='cx'] Literal[value=/${PHYSICAL}/]`, message: "Use logical utilities instead of physical ones." },
      ],
    },
  },
];
