// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packagesDir = path.resolve(__dirname, '..');

export default defineConfig({
  base: process.env.VITE_BASE_PATH || './',
  resolve: {
    alias: {
      '@fluidforge/core': path.join(packagesDir, 'core/src/index.ts'),
      '@fluidforge/symbols': path.join(packagesDir, 'symbols/src/index.ts'),
      '@fluidforge/physics': path.join(packagesDir, 'physics/src/index.ts'),
      '@fluidforge/formats': path.join(packagesDir, 'formats/src/index.ts'),
      '@fluidforge/examples': path.join(packagesDir, 'examples/src/index.ts'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
