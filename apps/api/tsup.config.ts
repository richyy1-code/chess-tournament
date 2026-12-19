import { defineConfig } from 'tsup';

// Bundle our own workspace packages (TypeScript source) into one file;
// npm dependencies stay external.
export default defineConfig({
  entry: ['src/server.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  noExternal: [/^@ct\//],
  skipNodeModulesBundle: true,
  clean: true,
});
