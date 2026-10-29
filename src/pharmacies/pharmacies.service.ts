import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUniqueViolation, Transactions, type Tx } from '../db/db.module.js';
import { UsersService } from '../users/users.service.js';
import {
  PharmaciesRepository,
  type NewPharmacy,
  type Pharmacy,
  type PharmacyChanges,
  type Role,
} from './pharmacies.repository.js';
import { localDate } from './timezone.js';

@Injectable()
export class PharmaciesService {
  constructor(
    private readonly pharmacies: PharmaciesRepository,
    private readonly transactions: Transactions,
    private readonly users: UsersService,
  ) {}

  /** Pharmacy + owner membership, atomically. Pass `tx` to join a caller's transaction (e.g. register). */
  createWithOwner(
    ownerId: string,
    data: NewPharmacy,
    tx?: Tx,
  ): Promise<Pharmacy> {
    return this.transactions.run(async (t) => {
      const pharmacy = await this.pharmacies.create(data, t);
      await this.pharmacies.addMember(
        { pharmacyId: pharmacy.id, userId: ownerId, role: 'owner' },
        t,
      );
      return pharmacy;
    }, tx);
  }

  async get(id: string): Promise<Pharmacy> {
    const pharmacy = await this.pharmacies.findById(id);
    if (!pharmacy) throw new NotFoundException('Pharmacy not found');
    return pharmacy;
  }

  /** The pharmacy's current date (YYYY-MM-DD) in its own timezone. */
  async today(id: string): Promise<string> {
    return localDate((await this.get(id)).timezone);
  }

  async update(id: string, data: PharmacyChanges): Promise<Pharmacy> {
    if (Object.keys(data).length === 0) return this.get(id); // nothing to set
    const pharmacy = await this.pharmacies.update(id, data);
    if (!pharmacy) throw new NotFoundException('Pharmacy not found');
    return pharmacy;
  }

  /** Adds an already-registered user to the pharmacy with the given role. */
  async addMember(pharmacyId: string, email: string, role: Role) {
    const user = await this.users.getByEmail(email);
    try {
      await this.pharmacies.addMember({ pharmacyId, userId: user.id, role });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ConflictException('User is already a member');
      throw err;
    }
    return {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      role,
    };
  }

  listForUser(userId: string) {
    return this.pharmacies.listForUser(userId);
  }

  /** The user's role in this pharmacy, or undefined if they are not a member. */
  async getRole(pharmacyId: string, userId: string): Promise<Role | undefined> {
    return (await this.pharmacies.findMembership(pharmacyId, userId))?.role;
  }
}
