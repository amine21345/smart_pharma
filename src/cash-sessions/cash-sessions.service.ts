import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUniqueViolation, Transactions, type Tx } from '../db/db.module.js';
import type { Role } from '../pharmacies/pharmacies.repository.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import {
  CashSessionsRepository,
  type Scope,
} from './cash-sessions.repository.js';

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const CASH = 'cash';

type Report = Awaited<ReturnType<CashSessionsRepository['report']>>;

/** Cash the drawer should hold: float + cash taken - cash refunded. */
export const expectedCash = (openingFloat: number, r: Report) =>
  round3(
    openingFloat +
      (r.payments.find((p) => p.method === CASH)?.amount ?? 0) -
      (r.refunds.find((p) => p.method === CASH)?.amount ?? 0),
  );

@Injectable()
export class CashSessionsService {
  constructor(
    private readonly sessions: CashSessionsRepository,
    private readonly transactions: Transactions,
    private readonly pharmacies: PharmaciesService,
  ) {}

  /** The caller's open till with its running totals, or null. */
  async current(pharmacyId: string, userId: string) {
    const open = await this.sessions.findOpen(pharmacyId, userId);
    return open ? this.get(pharmacyId, open.id) : null;
  }

  async open(pharmacyId: string, userId: string, openingFloat: number) {
    try {
      const session = await this.sessions.create({
        pharmacyId,
        userId,
        openingFloat,
      });
      return this.get(pharmacyId, session.id);
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ConflictException('You already have an open till');
      throw err;
    }
  }

  /** Session + report. Open sessions show the live expected cash; closed ones the frozen figures. */
  async get(pharmacyId: string, id: string) {
    const session = await this.sessions.findById(pharmacyId, id);
    if (!session) throw new NotFoundException('Till session not found');
    const report = await this.sessions.report({ sessionId: id });
    const expected = session.closedAt
      ? session.expectedCash!
      : expectedCash(session.openingFloat, report);
    return {
      ...session,
      expectedCash: expected,
      difference:
        session.countedCash === null
          ? null
          : round3(session.countedCash - expected),
      report,
    };
  }

  /** Own till, or any till for an owner. The count is final: closed sessions never change. */
  async close(
    pharmacyId: string,
    id: string,
    actor: { userId: string; role: Role },
    countedCash: number,
    note?: string,
  ) {
    await this.transactions.run(async (tx) => {
      const session = await this.sessions.findById(
        pharmacyId,
        id,
        tx,
        'update',
      );
      if (!session) throw new NotFoundException('Till session not found');
      if (session.userId !== actor.userId && actor.role !== 'owner') {
        throw new ForbiddenException(
          "Only an owner can close another cashier's till",
        );
      }
      if (session.closedAt)
        throw new ConflictException('This till is already closed');
      const report = await this.sessions.report({ sessionId: id }, tx);
      await this.sessions.close(
        id,
        {
          expectedCash: expectedCash(session.openingFloat, report),
          countedCash,
          note,
        },
        tx,
      );
    });
    return this.get(pharmacyId, id);
  }

  /** End-of-day: every till opened that day plus the day's totals across all app sales. */
  async day(pharmacyId: string, day?: string) {
    const date = day ?? (await this.pharmacies.today(pharmacyId));
    const [sessions, report] = await Promise.all([
      this.sessions.listForDay(pharmacyId, date),
      this.sessions.report({ pharmacyId, day: date }),
    ]);
    return { date, sessions, report };
  }

  // --- used by SalesService inside its transactions ---

  /** The cashier's open till, share-locked so it can't close before the sale commits. 409 when none. */
  async requireOpen(pharmacyId: string, userId: string, tx: Tx) {
    const session = await this.sessions.findOpen(
      pharmacyId,
      userId,
      tx,
      'share',
    );
    if (!session)
      throw new ConflictException('Open your till before taking payments');
    return session;
  }

  /** The caller's open till if any (cash refunds land in it). */
  findOpen(pharmacyId: string, userId: string, tx: Tx) {
    return this.sessions.findOpen(pharmacyId, userId, tx, 'share');
  }

  /** A sale in a closed till can't be voided: its count is final. Use a return instead. */
  async assertNotClosed(pharmacyId: string, sessionId: string | null, tx: Tx) {
    if (!sessionId) return;
    const session = await this.sessions.findById(
      pharmacyId,
      sessionId,
      tx,
      'share',
    );
    if (session?.closedAt)
      throw new ConflictException(
        'This sale belongs to a closed till; record a return instead',
      );
  }

  report(scope: Scope) {
    return this.sessions.report(scope);
  }
}
