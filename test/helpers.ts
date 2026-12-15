import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { DB, type Db } from '../src/db/db.module.js';
import { pharmacies, users } from '../src/db/schema.js';

export const PASSWORD = 'correct-horse-battery';

/**
 * Boots the real app against the DATABASE_URL in .env. Every user/pharmacy made through
 * `register` is deleted by `close()` (cascades to members, medicines, batches, movements).
 */
export async function createTestApp() {
  process.env.JWT_SECRET ??= 'e2e-secret';
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication<App> = setupApp(moduleRef.createNestApplication());
  await app.init();
  const userIds: string[] = [];
  const pharmacyIds: string[] = [];

  const api = (token?: string) => {
    const agent = request(app.getHttpServer());
    const auth = (r: request.Test) => (token ? r.set('Authorization', `Bearer ${token}`) : r);
    return {
      get: (url: string) => auth(agent.get(`/api${url}`)),
      post: (url: string) => auth(agent.post(`/api${url}`)),
      patch: (url: string) => auth(agent.patch(`/api${url}`)),
      put: (url: string) => auth(agent.put(`/api${url}`)),
      delete: (url: string) => auth(agent.delete(`/api${url}`)),
    };
  };

  const register = async (name: string) => {
    const email = `e2e-${name}-${randomUUID()}@test.local`;
    const res = await api()
      .post('/auth/register')
      .send({ email, password: PASSWORD, fullName: name, pharmacyName: `${name} Pharmacy` })
      .expect(201);
    userIds.push(res.body.user.id);
    pharmacyIds.push(res.body.pharmacy.id);
    return {
      email,
      userId: res.body.user.id as string,
      token: res.body.accessToken as string,
      pharmacyId: res.body.pharmacy.id as string,
    };
  };

  const close = async () => {
    const db = app.get<Db>(DB);
    if (pharmacyIds.length) await db.delete(pharmacies).where(inArray(pharmacies.id, pharmacyIds));
    if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
  };

  return { app, api, register, close };
}
