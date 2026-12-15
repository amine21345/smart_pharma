import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../src/db/db.module.js';
import { users } from '../src/db/schema.js';
import { createTestApp, PASSWORD as password } from './helpers.js';

describe('Auth & pharmacy access (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('health is public', () => t.api().get('/health').expect(200, { status: 'ok', db: 'up' }));

  it('rejects requests without a valid token', async () => {
    await t.api().get('/auth/me').expect(401);
    await t.api('not-a-jwt').get('/auth/me').expect(401);
  });

  it('rejects an expired token', async () => {
    const user = await t.register('expired-token');
    const expired = await t.app.get(JwtService).signAsync({ sub: user.userId }, { expiresIn: -60 });
    await t.api(expired).get('/auth/me').expect(401);
    await t.api(user.token).get('/auth/me').expect(200); // same user, fresh token
  });

  it("treats a valid token for a deleted user as logged out (401, not 404)", async () => {
    const gone = await t.register('deleted-user');
    await t.app.get<Db>(DB).delete(users).where(eq(users.id, gone.userId));
    await t.api(gone.token).get('/auth/me').expect(401);
  });

  it('register → login → me, and never leaks the password hash', async () => {
    const a = await t.register('alice');
    await t.api().post('/auth/login').send({ email: a.email.toUpperCase(), password }).expect(200);
    await t.api().post('/auth/login').send({ email: a.email, password: 'wrong-password' }).expect(401);
    await t.api().post('/auth/register').send({ email: a.email, password, fullName: 'x', pharmacyName: 'x' }).expect(409);

    const me = await t.api(a.token).get('/auth/me').expect(200);
    expect(me.body.pharmacies).toEqual([expect.objectContaining({ id: a.pharmacyId, role: 'owner' })]);
    expect(JSON.stringify(me.body)).not.toContain('passwordHash');
  });

  it('rejects invalid register input', () =>
    t.api().post('/auth/register').send({ email: 'nope', password: 'short' }).expect(400));

  it('refuses the reserved @demo.local domain (seeded demo accounts get roles by email)', () =>
    t.api().post('/auth/register').send({ email: 'Owner@Demo.Local', password: 'correct-horse-battery', fullName: 'x', pharmacyName: 'x' }).expect(400));

  it("user A cannot read pharmacy B's data (403)", async () => {
    const a = await t.register('a');
    const b = await t.register('b');
    await t.api(a.token).get(`/pharmacies/${a.pharmacyId}`).expect(200);
    await t.api(a.token).get(`/pharmacies/${b.pharmacyId}`).expect(403);
    await t.api(a.token).get('/pharmacies/not-a-uuid').expect(403);
  });

  it('staff cannot call an owner-only route', async () => {
    const owner = await t.register('owner');
    const staff = await t.register('staff');
    const members = `/pharmacies/${owner.pharmacyId}/members`;
    await t.api(owner.token).post(members).send({ email: staff.email, role: 'staff' }).expect(201);
    await t.api(owner.token).post(members).send({ email: staff.email, role: 'staff' }).expect(409);

    await t.api(staff.token).get(`/pharmacies/${owner.pharmacyId}`).expect(200);
    await t.api(staff.token).patch(`/pharmacies/${owner.pharmacyId}`).send({ name: 'Hijacked' }).expect(403);
    await t.api(staff.token).post(members).send({ email: owner.email, role: 'owner' }).expect(403);
    await t.api(owner.token).patch(`/pharmacies/${owner.pharmacyId}`).send({ name: 'Renamed' }).expect(200);
  });
});
