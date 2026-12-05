import js from '@eslint/js';
import globals from 'globals';

/**
 * Lint the card source, the tests, the browser checks and the build script.
 *
 * Only defect rules are enabled: the project has no formatter, so this must not
 * argue about layout. The bundle that the integration serves comes out of
 * `npm run build`, so it is generated rather than reviewed and is ignored.
 */
export default [
  {
    ignores: ['node_modules/**', 'custom_components/**/www/**', '.ruff_cache/**', 'test-results/**'],
  },
  js.configs.recommended,
  {
    files: ['frontend/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    rules: {
      // An unhandled rejection or an unused helper is a real defect; a style
      // preference is not this file's business.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-throw-literal': 'error',
      'no-constant-binary-expression': 'error',
      'no-self-compare': 'error',
      'no-unmodified-loop-condition': 'error',
    },
  },
  {
    // Node test files, the Playwright config and the browser checks: the
    // callbacks passed to page.evaluate run in the page, so both global sets
    // are in scope.
    files: ['*.test.js', 'test-support/**/*.js', 'playwright.config.js', 'e2e/**/*.js', 'e2e/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
];
