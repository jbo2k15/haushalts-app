// ESLint prüft hier auf echte Fehler (unbenutzte oder unbekannte Namen,
// falsch benutzte Hooks ...), nicht auf Formatierung. Einen Formatierer gibt
// es bewusst nicht: Stil vom umgebenden Code übernehmen (siehe CLAUDE.md).
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'

export default [
  { ignores: ['node_modules/', 'dist/', 'dev-dist/', 'test-results/', 'playwright-report/', 'public/'] },
  js.configs.recommended,
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      // __APP_VERSION__ setzt Vite beim Bauen ein (vite.config.js, define).
      globals: { ...globals.browser, ...globals.serviceworker, __APP_VERSION__: 'readonly' },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      // Ein leeres `catch {}` heißt hier bewusst "Fehlschlag ist egal" (z. B.
      // localStorage im privaten Modus, Mail nach Freigabe).
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Die beiden klassischen Hook-Regeln. Die zusätzlichen Compiler-Regeln des
      // Plugins bleiben aus: Die App nutzt den React Compiler nicht.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // Playwright-Tests, Konfigurationen und Skripte laufen in Node.
    files: ['e2e/**', 'e2e-screenshots/**', 'scripts/**', '*.js', '*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      // Ein leeres `catch {}` heißt hier bewusst "Fehlschlag ist egal" (z. B.
      // localStorage im privaten Modus, Mail nach Freigabe).
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    // Funktionen, die ein Playwright-Test an page.evaluate() übergibt, laufen
    // im Browser und dürfen dessen Namen benutzen (document, getComputedStyle).
    files: ['e2e/**'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
]
