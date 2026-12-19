import { defineConfig } from 'vitest/config';

// One test run across every workspace. Database tests skip themselves
// unless DATABASE_URL is set.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/api', 'apps/web'],
    exclude: ['e2e/**', '**/node_modules/**'],
  },
});
