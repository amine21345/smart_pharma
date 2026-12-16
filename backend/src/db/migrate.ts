/**
 * Production migrations: `node dist/db/migrate.js` (the Docker image runs it before the API).
 * Same journal as `pnpm db:migrate` (drizzle.__drizzle_migrations), but needs only drizzle-orm,
 * since drizzle-kit is a devDependency and is pruned from the image.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const db = drizzle({ connection: process.env.DATABASE_URL! });
try {
  await migrate(db, { migrationsFolder: './drizzle' });
  console.log('Migrations applied');
} finally {
  await db.$client.end();
}
