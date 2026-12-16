import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type AuditEntry, AuditService } from '../audit/audit.service.js';
import { DashboardService } from '../dashboard/dashboard.service.js';
import { isUniqueViolation, Transactions, type Tx } from '../db/db.module.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import { medicineKey, TransfersService } from '../transfers/transfers.service.js';
import { UsersService } from '../users/users.service.js';
import { OrganizationsRepository, type OrgRole } from './organizations.repository.js';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A group of pharmacies (plans/phase-15-multi-pharmacy.md). Org roles never replace pharmacy roles:
 * org_viewer reads the org's pharmacies through these endpoints, org_admin also attaches its own pharmacies,
 * adds members and makes group orders. Stock actions in a pharmacy still need a role in that pharmacy.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    private readonly orgs: OrganizationsRepository,
    private readonly transactions: Transactions,
    private readonly pharmacies: PharmaciesService,
    private readonly users: UsersService,
    private readonly dashboards: DashboardService,
    private readonly transfers: TransfersService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly audit: AuditService,
  ) {}

  listForUser(userId: string) {
    return this.orgs.listForUser(userId);
  }

  async getRole(organizationId: string, userId: string): Promise<OrgRole | undefined> {
    return (await this.orgs.findMembership(organizationId, userId))?.role;
  }

  /** The creator becomes org_admin. */
  create(userId: string, name: string) {
    return this.transactions.run(async (tx) => {
      const org = await this.orgs.create({ name, createdBy: userId }, tx);
      await this.orgs.addMember({ organizationId: org.id, userId, role: 'org_admin' }, tx);
      return { ...org, role: 'org_admin' as const };
    });
  }

  async get(organizationId: string, userId: string) {
    const org = await this.orgs.find(organizationId);
    if (!org) throw new NotFoundException('Organization not found');
    const [pharmacies, members, role] = await Promise.all([
      this.orgs.pharmacies(organizationId),
      this.orgs.members(organizationId),
      this.getRole(organizationId, userId),
    ]);
    return { ...org, role, pharmacies, members };
  }

  /** Org admin, and owner of the pharmacy: only your own pharmacies join. A pharmacy is in at most one org. */
  async attach(organizationId: string, pharmacyId: string, userId: string) {
    if ((await this.pharmacies.getRole(pharmacyId, userId)) !== 'owner') {
      throw new ForbiddenException('Only an owner of the pharmacy can add it to an organization');
    }
    return this.transactions.run(async (tx) => {
      const row = await this.orgs.attach(pharmacyId, organizationId, tx);
      if (!row) throw new ConflictException('This pharmacy is already in an organization');
      await this.audit.record({ pharmacyId, userId, action: 'org.attach', entity: 'pharmacy', entityId: pharmacyId, after: { organizationId } }, tx);
      return row;
    });
  }

  /** Org admin. Refused while transfers to or from the pharmacy are still open. */
  async detach(organizationId: string, pharmacyId: string, userId: string) {
    if (await this.transfers.countOpen(pharmacyId)) {
      throw new ConflictException('Receive or cancel its open transfers first');
    }
    return this.transactions.run(async (tx) => {
      // detach's UPDATE locks the pharmacy row first, so a group-order receive (FOR SHARE) can't slip in between
      const row = await this.orgs.detach(pharmacyId, organizationId, tx);
      if (!row) throw new NotFoundException('Pharmacy not in this organization');
      if (await this.orgs.countOpenGroupLines(organizationId, pharmacyId, tx)) {
        throw new ConflictException('Receive or delete the group orders that deliver to it first');
      }
      await this.audit.record({ pharmacyId, userId, action: 'org.detach', entity: 'pharmacy', entityId: pharmacyId, before: { organizationId } }, tx);
      return { removed: pharmacyId };
    });
  }

  /** Org admin adds an already-registered user. The entry goes to every pharmacy of the org. */
  async addMember(organizationId: string, email: string, role: OrgRole, actorId: string) {
    const user = await this.users.getByEmail(email);
    try {
      await this.transactions.run(async (tx) => {
        await this.orgs.addMember({ organizationId, userId: user.id, role }, tx);
        await this.recordInOrg(organizationId, { userId: actorId, action: 'org.member_add', entity: 'org_member', entityId: user.id, after: { email: user.email, role } }, tx);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('User is already a member');
      throw err;
    }
    return { userId: user.id, email: user.email, fullName: user.fullName, role };
  }

  /** Org admin. An organization always keeps one org_admin. */
  removeMember(organizationId: string, userId: string, actorId: string) {
    return this.transactions.run(async (tx) => {
      const members = await this.orgs.lockMembers(organizationId, tx);
      const member = members.find((m) => m.userId === userId);
      if (!member) throw new NotFoundException('Member not found');
      if (member.role === 'org_admin' && members.filter((m) => m.role === 'org_admin').length <= 1) {
        throw new ConflictException('An organization needs at least one org admin');
      }
      await this.orgs.removeMember(organizationId, userId, tx);
      await this.recordInOrg(organizationId, { userId: actorId, action: 'org.member_remove', entity: 'org_member', entityId: userId, before: { role: member.role } }, tx);
      return { removed: userId };
    });
  }

  /**
   * Any org member. Per location side by side: stock, alerts and sales (the pharmacy dashboard's numbers),
   * the network forecast (sum of the locations' latest forecasts per medicine), transfers, drafts, group orders.
   */
  async dashboard(organizationId: string) {
    const pharmacies = await this.orgs.pharmacies(organizationId);
    const ids = pharmacies.map((p) => p.id);
    const [locations, forecastRows, transfers, drafts, groupOrders] = await Promise.all([
      Promise.all(
        pharmacies.map(async (p) => {
          const [stats, alerts] = await Promise.all([this.dashboards.stats(p.id), this.dashboards.alerts(p.id)]);
          return {
            ...p,
            stats,
            alerts: {
              critical: alerts.filter((a) => a.severity === 'critical').length,
              warning: alerts.filter((a) => a.severity === 'warning').length,
              top: alerts.slice(0, 3).map((a) => ({ type: a.type, severity: a.severity, medicineName: a.medicineName })),
            },
          };
        }),
      ),
      ids.length ? this.orgs.latestForecasts(ids) : Promise.resolve([]),
      this.transfers.listForOrganization(organizationId),
      this.purchaseOrders.drafts(ids),
      this.purchaseOrders.groupOrders(organizationId),
    ]);
    const name = new Map(pharmacies.map((p) => [p.id, p.name]));
    return {
      locations,
      forecast: networkForecast(forecastRows),
      transfers,
      drafts: drafts.map((d) => ({ ...d, pharmacyName: name.get(d.pharmacyId) ?? '' })),
      groupOrders: groupOrders.map((g) => ({ ...g, leadPharmacyName: name.get(g.leadPharmacyId) ?? '' })),
    };
  }

  /** Org admin: combines draft orders of several locations into one group order held by `leadPharmacyId`. */
  async createGroupOrder(organizationId: string, leadPharmacyId: string, orderIds: string[], userId: string) {
    const ids = (await this.orgs.pharmacies(organizationId)).map((p) => p.id);
    if (!ids.includes(leadPharmacyId)) throw new NotFoundException('Lead pharmacy not in this organization');
    return this.purchaseOrders.createGroup(organizationId, leadPharmacyId, ids, orderIds, userId);
  }

  /** audit_log is per pharmacy: an org-level change is written to each of its pharmacies. */
  private async recordInOrg(organizationId: string, entry: Omit<AuditEntry, 'pharmacyId'>, tx: Tx) {
    for (const p of await this.orgs.pharmacies(organizationId, tx)) {
      await this.audit.record({ ...entry, pharmacyId: p.id, after: { ...(entry.after as object), organizationId } }, tx);
    }
  }
}

/** Per medicine (matched across locations like transfers): each location's latest 7/30-day forecast and the org total. */
export function networkForecast(
  rows: { pharmacyId: string; medicineId: string; name: string; gtin: string | null; horizonDays: number; predictedUnits: number }[],
) {
  const byKey = new Map<string, { medicineName: string; locations: Record<string, { units7: number; units30: number }>; units7: number; units30: number }>();
  for (const r of rows) {
    if (r.horizonDays !== 7 && r.horizonDays !== 30) continue;
    const key = medicineKey(r);
    const m = byKey.get(key) ?? { medicineName: r.name, locations: {}, units7: 0, units30: 0 };
    const loc = (m.locations[r.pharmacyId] ??= { units7: 0, units30: 0 });
    const field = r.horizonDays === 7 ? 'units7' : 'units30';
    loc[field] = round2(loc[field] + r.predictedUnits);
    m[field] = round2(m[field] + r.predictedUnits);
    byKey.set(key, m);
  }
  return [...byKey.values()].sort((a, b) => b.units30 - a.units30 || a.medicineName.localeCompare(b.medicineName));
}
