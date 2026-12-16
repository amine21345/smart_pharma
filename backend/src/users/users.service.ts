import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isUniqueViolation, type Tx } from '../db/db.module.js';
import { UsersRepository, type User } from './users.repository.js';

export type PublicUser = Omit<User, 'passwordHash'>;

const toPublic = ({ passwordHash: _, ...user }: User): PublicUser => user;
const normalizeEmail = (email: string) => email.trim().toLowerCase();

@Injectable()
export class UsersService {
  constructor(private readonly users: UsersRepository) {}

  async getById(id: string): Promise<PublicUser> {
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return toPublic(user);
  }

  async getByEmail(email: string): Promise<PublicUser> {
    const user = await this.users.findByEmail(normalizeEmail(email));
    if (!user) throw new NotFoundException('No user with that email; they must register first');
    return toPublic(user);
  }

  /** Includes passwordHash: only for verifying a login. */
  findForLogin(email: string): Promise<User | undefined> {
    return this.users.findByEmail(normalizeEmail(email));
  }

  async create(
    data: { email: string; passwordHash: string; fullName: string },
    tx?: Tx,
  ): Promise<PublicUser> {
    try {
      const user = await this.users.create({ ...data, email: normalizeEmail(data.email) }, tx);
      return toPublic(user);
    } catch (err) {
      // The unique index is the source of truth; a pre-check would race.
      if (isUniqueViolation(err)) throw new ConflictException('Email already registered');
      throw err;
    }
  }
}
