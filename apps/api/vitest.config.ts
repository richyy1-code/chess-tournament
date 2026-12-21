import { defineProject } from 'vitest/config';

// The database tests share one Postgres. Background scans (notifications,
// the tournament runner) see every test's rows, so files running at the
// same time can take each other's work. Run this package's files one at a time.
export default defineProject({
  test: {
    name: '@ct/api',
    fileParallelism: false,
  },
});
