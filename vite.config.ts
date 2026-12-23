import { defineConfig } from 'vitest/config';
export default defineConfig({ base: './',
  test: { server: { deps: { inline: ['quickhull3d'] } } }, build: { chunkSizeWarningLimit: 3000 }, worker: { format: 'es' } });
