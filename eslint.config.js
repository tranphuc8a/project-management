import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const i18nRestrictedSyntax = [
  {
    selector: 'JSXText[value=/[A-Za-zÀ-ỹ]{2}/]',
    message: "Hard-coded UI text: use t('key') from apps/web/src/i18n.",
  },
  {
    selector:
      'JSXAttribute[name.name=/^(label|title|placeholder|aria-label|okText|cancelText|description|alt|subTitle)$/] > Literal[value=/[A-Za-zÀ-ỹ]{2}/]',
    message: "Hard-coded UI text in an attribute: use t('key') from apps/web/src/i18n.",
  },
];

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/coverage/**', '**/node_modules/**', '**/playwright-report/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  // i18n: user-facing text comes from the dictionary (apps/web/src/i18n). `error` everywhere in the
  // web app except the Repositories screens (LR-I1b still migrating them: `warn`) and the files
  // that are not product UI (dictionaries, the /_ds gallery). docs/design/12-glossary.md.
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: [
      'apps/web/src/i18n/**',
      'apps/web/src/screens/repositories/**',
      'apps/web/src/design-system/DesignSystemGallery.tsx',
      'apps/web/src/design-system/LayoutDemo.tsx',
      'apps/web/src/design-system/ListViewDemo.tsx',
    ],
    rules: { 'no-restricted-syntax': ['error', ...i18nRestrictedSyntax] },
  },
  {
    files: ['apps/web/src/screens/repositories/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['warn', ...i18nRestrictedSyntax] },
  },
  eslintConfigPrettier,
);
