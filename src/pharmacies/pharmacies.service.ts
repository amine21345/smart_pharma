import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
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
    private readonly audit: AuditService,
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

  /** Settings; the audit entry keeps only the fields that really changed. */
  async update(id: string, data: PharmacyChanges, userId: string): Promise<Pharmacy> {
    if (Object.keys(data).length === 0) return this.get(id); // nothing to set
    return this.transactions.run(async (tx) => {
      const before = await this.pharmacies.findById(id, tx);
      const pharmacy = await this.pharmacies.update(id, data, tx);
      if (!before || !pharmacy) throw new NotFoundException('Pharmacy not found');
      const keys = (Object.keys(data) as (keyof PharmacyChanges)[]).filter(
        (k) => JSON.stringify(before[k]) !== JSON.stringify(pharmacy[k]),
      );
      if (keys.length) {
        await this.audit.record(
          {
            pharmacyId: id,
            userId,
            action: 'pharmacy.settings',
            entity: 'pharmacy',
            entityId: id,
            before: Object.fromEntries(keys.map((k) => [k, before[k]])),
            after: Object.fromEntries(keys.map((k) => [k, pharmacy[k]])),
          },
          tx,
        );
      }
      return pharmacy;
    });
  }

  listMembers(pharmacyId: string) {
    return this.pharmacies.listMembers(pharmacyId);
  }

  /** Owner. A pharmacy always keeps at least one owner. */
  changeRole(pharmacyId: string, userId: string, role: Role, actorId: string) {
    return this.transactions.run(async (tx) => {
      const member = await this.ownerSafe(pharmacyId, userId, role === 'owner', tx);
      if (member.role === role) return { userId, role };
      await this.pharmacies.setRole(pharmacyId, userId, role, tx);
      await this.audit.record(
        { pharmacyId, userId: actorId, action: 'member.role', entity: 'member', entityId: userId, before: { role: member.role }, after: { role } },
        tx,
      );
      return { userId, role };
    });
  }

  /** Owner. Removes access only: the user's past sales and movements keep their name. */
  removeMember(pharmacyId: string, userId: string, actorId: string) {
    return this.transactions.run(async (tx) => {
      const member = await this.ownerSafe(pharmacyId, userId, false, tx);
      await this.pharmacies.removeMember(pharmacyId, userId, tx);
      await this.audit.record(
        { pharmacyId, userId: actorId, action: 'member.remove', entity: 'member', entityId: userId, before: { role: member.role } },
        tx,
      );
      return { removed: userId };
    });
  }

  /** The member, once sure the change leaves an owner (`staysOwner` = still an owner afterwards). */
  private async ownerSafe(pharmacyId: string, userId: string, staysOwner: boolean, tx: Tx) {
    const members = await this.pharmacies.lockMembers(pharmacyId, tx);
    const member = members.find((m) => m.userId === userId);
    if (!member) throw new NotFoundException('Member not found');
    const owners = members.filter((m) => m.role === 'owner').length;
    if (member.role === 'owner' && !staysOwner && owners <= 1) {
      throw new ConflictException('A pharmacy needs at least one owner: make someone else owner first');
    }
    return member;
  }

  /** Adds an already-registered user to the pharmacy with the given role. */
  async addMember(pharmacyId: string, email: string, role: Role, actorId: string) {
    const user = await this.users.getByEmail(email);
    try {
      await this.transactions.run(async (tx) => {
        await this.pharmacies.addMember({ pharmacyId, userId: user.id, role }, tx);
        await this.audit.record(
          { pharmacyId, userId: actorId, action: 'member.add', entity: 'member', entityId: user.id, after: { email: user.email, role } },
          tx,
        );
      });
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

  /** Any member, for themselves: the daily email digest (phase 14). */
  async setEmailDigest(pharmacyId: string, userId: string, emailDigest: boolean) {
    await this.pharmacies.setEmailDigest(pharmacyId, userId, emailDigest);
    return { emailDigest };
  }

  listForUser(userId: string) {
    return this.pharmacies.listForUser(userId);
  }

  /** The user's role in this pharmacy, or undefined if they are not a member. */
  async getRole(pharmacyId: string, userId: string): Promise<Role | undefined> {
    return (await this.pharmacies.findMembership(pharmacyId, userId))?.role;
  }
}
