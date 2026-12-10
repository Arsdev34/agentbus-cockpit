import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  test: {
    setupFiles: ['./src/__tests__/setup.ts'],
    // A backstop for the whole run, not a wait. No test waits on wall-clock
    // time (noWallClock.test.ts): each waits for a condition, and time the
    // code needs comes from a fake clock. So a test's own speed never decides
    // whether it passes; a machine under load only makes it slower. These
    // limits only end a wait that would never end, such as a condition that
    // never comes true; vitest has no limit for the run as a whole, so the one
    // per test stands in for it, set far above any test's run time under load.
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
