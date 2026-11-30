import { defineConfig } from 'vitest/config';
import { getTestDatabaseUrl } from './src/test/test-database-url.ts';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globalSetup: ['./src/test/global-setup.ts'],
    // All test files share one database, so they run one after another.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      JOBS_ENABLED: 'false',
      STORAGE_DIR: '.data/test-storage',
      DATABASE_URL: getTestDatabaseUrl().url,
    },
  },
});
