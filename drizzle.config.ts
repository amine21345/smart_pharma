import { defineConfig } from 'drizzle-kit';

try {
  process.loadEnvFile(); // reads .env locally; in Docker the env is already set
} catch {}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  casing: 'snake_case',
  dbCredentials: { url: process.env.DATABASE_URL! },
});
