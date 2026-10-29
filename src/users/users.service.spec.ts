import { ConflictException } from '@nestjs/common';
import type { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

describe('UsersService.create', () => {
  const input = { email: '  Amine@Example.COM ', passwordHash: 'hash', fullName: 'Amine' };

  it('stores a normalized email and never returns the password hash', async () => {
    const create = vi.fn(async (data) => ({ id: 'u1', createdAt: new Date(), ...data }));
    const service = new UsersService({ create } as unknown as UsersRepository);

    const user = await service.create(input);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ email: 'amine@example.com' }), undefined);
    expect(user).not.toHaveProperty('passwordHash');
  });

  it('turns a duplicate email (Drizzle-wrapped 23505) into 409 Conflict', async () => {
    const create = vi.fn().mockRejectedValue(Object.assign(new Error('query failed'), { cause: { code: '23505' } }));
    const service = new UsersService({ create } as unknown as UsersRepository);

    await expect(service.create(input)).rejects.toBeInstanceOf(ConflictException);
  });
});
