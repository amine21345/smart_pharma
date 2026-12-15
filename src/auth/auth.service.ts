import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { Transactions } from '../db/db.module.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { UsersService } from '../users/users.service.js';
import type { JwtPayload } from './auth.guard.js';
import type { LoginDto, RegisterDto } from './auth.dto.js';

// Verified when the email is unknown, so a wrong email takes as long as a wrong password
// (otherwise response time reveals which emails are registered).
const dummyHash = argon2.hash('timing-equalizer');

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly pharmacies: PharmaciesService,
    private readonly transactions: Transactions,
    private readonly jwt: JwtService,
  ) {}

  /** User + their first pharmacy (as owner) in one transaction: never a user without a pharmacy. */
  async register(dto: RegisterDto) {
    // @demo.local is reserved for seeded demo accounts, which get roles by email; never let anyone pre-claim one
    if (dto.email.trim().toLowerCase().endsWith('@demo.local')) {
      throw new BadRequestException('This email domain is reserved for demo accounts');
    }
    const passwordHash = await argon2.hash(dto.password);
    const { user, pharmacy } = await this.transactions.run(async (tx) => {
      const user = await this.users.create(
        { email: dto.email, passwordHash, fullName: dto.fullName },
        tx,
      );
      const pharmacy = await this.pharmacies.createWithOwner(
        user.id,
        { name: dto.pharmacyName, address: dto.pharmacyAddress },
        tx,
      );
      return { user, pharmacy };
    });
    return { accessToken: await this.sign(user.id), user, pharmacy };
  }

  async login(dto: LoginDto) {
    const user = await this.users.findForLogin(dto.email);
    const valid = await argon2.verify(user?.passwordHash ?? (await dummyHash), dto.password);
    if (!user || !valid) throw new UnauthorizedException('Invalid email or password');
    return { accessToken: await this.sign(user.id) };
  }

  async me(userId: string) {
    const [user, memberships] = await Promise.all([
      // A valid token whose user was deleted is a dead session (401 -> login), not a missing resource (404)
      this.users.getById(userId).catch((err: unknown) => {
        throw err instanceof NotFoundException ? new UnauthorizedException('Session no longer valid') : err;
      }),
      this.pharmacies.listForUser(userId),
    ]);
    return { user, pharmacies: memberships.map(({ pharmacy, ...member }) => ({ ...pharmacy, ...member })) };
  }

  private sign(userId: string) {
    return this.jwt.signAsync({ sub: userId } satisfies JwtPayload);
  }
}
