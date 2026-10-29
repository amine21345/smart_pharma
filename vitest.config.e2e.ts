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
  },
});
