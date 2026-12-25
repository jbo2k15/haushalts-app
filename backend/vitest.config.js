import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    globalSetup: './tests/global-setup.js',
    setupFiles: ['./tests/setup.js'],
    fileParallelism: false,
    testTimeout: 30000,
    coverage: {
      provider: 'v8',
      // Alle Quelldateien zählen, auch solche, die kein Test lädt - sonst
      // sähe eine ungetestete Datei wie "nicht vorhanden" aus.
      include: ['src/**/*.js'],
      reporter: ['text-summary', 'text'],
      // Untergrenze knapp unter dem gemessenen Stand vom 25.12.2026 (Zeilen
      // 93,0 %, Anweisungen 90,8 %, Funktionen 91,9 %, Zweige 86,6 %). Sie soll
      // nur verhindern, dass größere Stücke ungetestet dazukommen. Steigt die
      // Abdeckung dauerhaft, die Werte nachziehen; gesenkt werden sie nicht,
      // um einen Lauf grün zu bekommen.
      thresholds: { lines: 91, statements: 89, functions: 90, branches: 85 },
    },
    env: {
      NODE_ENV: 'test',
      TZ: 'UTC',
      JWT_SECRET: 'test-secret-key-that-is-long-enough-32chars!!',
      FRONTEND_URL: 'http://localhost:3000',
      DATABASE_URL: 'file:./test.db',
      DOTENV_CONFIG_QUIET: 'true',
      VAPID_EMAIL: 'mailto:test@example.com',
      // Throwaway key pair generated solely for this test config - never
      // reuse a real/production VAPID key here (see GitGuardian incident
      // 2026-07-04, a prior real key was accidentally committed this way).
      VAPID_PUBLIC_KEY: 'BM0_MgXrWfyRUM3T3xHFp_nY1TB2Y3_Rk5NXj__J6-Sk5rsFfnI95kMYFYezUupToHUYavrJlQ32__9eukK_zg0',
      VAPID_PRIVATE_KEY: 'dAgHpsSib6vc44tkUUka-lnMQnKwciPp11MpR58L2So',
    },
  },
})
