import { defineConfig } from 'tsup';
export default defineConfig({
  entry: ['src/cli.ts'], format: ['cjs'], target: 'node20', outDir: 'dist', clean: true,
  noExternal: ['@repo-watch/shared'],
});
