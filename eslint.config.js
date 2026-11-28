import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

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
  // i18n: user-facing text comes from the dictionary (apps/web/src/i18n). Turned on per directory
  // as it is migrated (`warn` first; docs/design/12-glossary.md), alongside scripts/check-i18n.mjs.
  {
    files: [
      'apps/web/src/App.tsx',
      'apps/web/src/shell/**/*.{ts,tsx}',
      'apps/web/src/panels/**/*.{ts,tsx}',
      'apps/web/src/design-system/**/*.{ts,tsx}',
    ],
    ignores: [
      'apps/web/src/design-system/DesignSystemGallery.tsx',
      'apps/web/src/design-system/LayoutDemo.tsx',
      'apps/web/src/design-system/ListViewDemo.tsx',
    ],
    rules: {
      'no-restricted-syntax': [
        'warn',
        {
          selector: 'JSXText[value=/[A-Za-zÀ-ỹ]{2}/]',
          message: 'Hard-coded UI text: use t(\'key\') from apps/web/src/i18n.',
        },
        {
          selector:
            "JSXAttribute[name.name=/^(label|title|placeholder|aria-label|okText|cancelText|description|alt|subTitle)$/] > Literal[value=/[A-Za-zÀ-ỹ]{2}/]",
          message: 'Hard-coded UI text in an attribute: use t(\'key\') from apps/web/src/i18n.',
        },
      ],
    },
  },
  eslintConfigPrettier,
);
