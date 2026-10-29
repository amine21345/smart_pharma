import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { users } from '../db/schema.js';

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findById(id: string, tx: Executor = this.db) {
    return tx.query.users.findFirst({ where: eq(users.id, id) });
  }

  findByEmail(email: string, tx: Executor = this.db) {
    return tx.query.users.findFirst({ where: eq(users.email, email) });
  }

  async create(data: NewUser, tx: Executor = this.db): Promise<User> {
    const [user] = await tx.insert(users).values(data).returning();
    return user;
  }
}
