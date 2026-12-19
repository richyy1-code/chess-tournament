import { defineConfig } from '@playwright/test';

// Browser tests run the real API and web app with dev auth against DATABASE_URL.
// Locally, set CHROME_PATH to use an installed Chrome instead of Playwright's browser.
const db = process.env.DATABASE_URL ?? 'postgres://chess:chess@localhost:5432/chess_tournament';

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: 'http://localhost:5173',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npx tsx apps/api/src/server.ts',
      url: 'http://localhost:3001/api/health',
      env: { DATABASE_URL: db, DEV_AUTH: 'true', PORT: '3001', CORS_ORIGIN: 'http://localhost:5173' },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev -w @ct/web -- --port 5173 --strictPort',
      url: 'http://localhost:5173',
      env: { VITE_DEV_AUTH: 'true' },
      reuseExistingServer: !process.env.CI,
    },
  ],
});
