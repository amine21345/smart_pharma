import { defineConfig } from 'vitest/config';

try {
  process.loadEnvFile(); // e2e tests hit the real DB from .env (docker compose up -d db)
} catch {}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    env: { NIGHTLY_JOBS: 'off' }, // the tests boot AppModule; its 02:00 cron must never fire there
    // All files share one DB; in parallel, argon2 + pool contention blows the 5 s default.
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
