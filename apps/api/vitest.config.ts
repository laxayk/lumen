import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // DB tests share one test database, so files must not run concurrently.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000
  }
});
