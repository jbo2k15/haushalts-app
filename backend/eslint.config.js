// ESLint prüft hier auf echte Fehler (unbenutzte oder unbekannte Namen,
// vergessenes await in Bedingungen, doppelte Schlüssel ...), nicht auf
// Formatierung. Einen Formatierer gibt es bewusst nicht: Stil vom umgebenden
// Code übernehmen (siehe CLAUDE.md).
import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['node_modules/', 'coverage/', 'src/generated/'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      // Platzhalter mit führendem Unterstrich sind Absicht (z. B. `_req`, `_label`
      // in it.each); alles andere Unbenutzte ist meist ein Überbleibsel.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      // Ein leeres `catch {}` heißt hier bewusst "Fehlschlag ist egal" (z. B.
      // localStorage im privaten Modus, Mail nach Freigabe).
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['tests/**'],
    languageOptions: { globals: { ...globals.vitest } },
  },
]
