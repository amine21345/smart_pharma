import { UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import type { Transactions, Tx } from '../db/db.module.js';
import type { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import type { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';

describe('AuthService', () => {
  const tx = { id: 'tx' } as unknown as Tx;
  const setup = (users: Partial<Record<keyof UsersService, unknown>>) => {
    const pharmacies = { createWithOwner: vi.fn().mockResolvedValue({ id: 'p1' }) };
    const transactions = { run: vi.fn((fn: (t: Tx) => Promise<unknown>) => fn(tx)) };
    const jwt = { signAsync: vi.fn().mockResolvedValue('token') };
    const service = new AuthService(
      users as unknown as UsersService,
      pharmacies as unknown as PharmaciesService,
      transactions as unknown as Transactions,
      jwt as unknown as JwtService,
    );
    return { service, pharmacies };
  };

  it('register hashes the password and creates user + pharmacy in one transaction', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'u1' });
    const { service, pharmacies } = setup({ create });

    await service.register({ email: 'a@b.c', password: 'secret123', fullName: 'A', pharmacyName: 'P' });

    const [data, usedTx] = create.mock.calls[0];
    expect(usedTx).toBe(tx);
    expect(await argon2.verify(data.passwordHash, 'secret123')).toBe(true);
    expect(pharmacies.createWithOwner).toHaveBeenCalledWith('u1', { name: 'P', address: undefined }, tx);
  });

  it('login gives the same 401 for an unknown email and a wrong password', async () => {
    const passwordHash = await argon2.hash('right');
    const known = setup({ findForLogin: vi.fn().mockResolvedValue({ id: 'u1', passwordHash }) });
    const unknown = setup({ findForLogin: vi.fn().mockResolvedValue(undefined) });

    await expect(known.service.login({ email: 'a@b.c', password: 'wrong' })).rejects.toThrow(UnauthorizedException);
    await expect(unknown.service.login({ email: 'x@b.c', password: 'right' })).rejects.toThrow(UnauthorizedException);
    await expect(known.service.login({ email: 'a@b.c', password: 'right' })).resolves.toEqual({ accessToken: 'token' });
  });
});
