import { defineConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

export default defineConfig({
  plugins: viteConfig.plugins,
  test: {
    environment: 'jsdom',
    include: ['test/renderer/**/*.test.js'],
    restoreMocks: true,
    maxWorkers: 1,
  },
});
