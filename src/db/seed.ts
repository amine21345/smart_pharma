/**
 * Demo data: `pnpm db:seed`. Rebuilds ONLY the pharmacies named DEMO_NAME and BRANCH_NAME and the organization
 * DEMO_ORG that groups them (phase 15), in one transaction.
 * Env: SEED_OWNER_EMAIL (required, an already-registered user: owner of both + org_admin), SEED_PASSWORD (optional:
 * creates owner@demo.local (owner of both + org_admin), pharmacist@demo.local (both pharmacies), staff@demo.local and orgviewer@demo.local (org_viewer + branch staff)),
 * SEED_SALES_CSV (default ../ml-service/data/salesdaily.csv).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import * as argon2 from 'argon2';
import { eq, inArray, sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { Transactions } from './db.module.js';
import {
  batches,
  medicines,
  organizationMembers,
  organizations,
  pharmacies,
  pharmacyMembers,
  saleItems,
  sales,
  users,
} from './schema.js';

const DEMO_NAME = 'Demo Pharmacy (example data)';
// Phase 15: a second, smaller location (the same Kaggle history × 0.4) and the organization grouping both.
const BRANCH_NAME = 'Demo Branch (example data)';
const DEMO_ORG = 'Demo Group (example data)';
const DAY = 86_400_000;

// Kaggle "Pharma Sales Data" categories (WHO ATC codes).
const CATEGORIES: Record<string, string> = {
  M01AB: 'Anti-inflammatory (acetic acid derivatives)',
  M01AE: 'Anti-inflammatory (propionic acid derivatives)',
  N02BA: 'Analgesics (salicylic acid derivatives)',
  N02BE: 'Analgesics (paracetamol type)',
  N05B: 'Anxiolytics',
  N05C: 'Hypnotics and sedatives',
  R03: 'Drugs for obstructive airway diseases',
  R06: 'Antihistamines for systemic use',
};

// Made-up purchase price per unit (demo only), so the inventory value card has a number.
const UNIT_COST: Record<string, number> = {
  M01AB: 3.2,
  M01AE: 2.8,
  N02BA: 1.9,
  N02BE: 1.5,
  N05B: 4.6,
  N05C: 5.4,
  R03: 7.9,
  R06: 3.1,
};

// One medicine per badge state the frontend shows; everything else is healthy.
type Scenario =
  | 'healthy'
  | 'expired-on-shelf'
  | 'expiring-soon'
  | 'below-min'
  | 'out-of-stock'
  | 'surplus';
const SCENARIO: Record<string, Scenario> = {
  M01AB: 'expired-on-shelf',
  M01AE: 'expiring-soon',
  N05B: 'below-min',
  R06: 'out-of-stock',
};
// The branch mirrors the main pharmacy so replenishment has transfers to suggest both ways: it holds plenty of
// what the main pharmacy lacks (R06, N05B) and has none of M01AE, which expires on the main pharmacy's shelf.
const BRANCH_SCENARIO: Record<string, Scenario> = {
  R06: 'surplus',
  N05B: 'surplus',
  M01AE: 'out-of-stock',
};
const LOCATIONS = [
  {
    name: DEMO_NAME,
    address: '1 Example Street (demo data, not a real pharmacy)',
    scale: 1,
    scenario: SCENARIO,
    prefix: 'DEMO',
  },
  {
    name: BRANCH_NAME,
    address: '2 Example Avenue (demo data, not a real pharmacy)',
    scale: 0.4,
    scenario: BRANCH_SCENARIO,
    prefix: 'BR',
  },
];

const round2 = (n: number) => Math.round(n * 100) / 100;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const todayUtc = () =>
  Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  );

type Day = { date: number; units: Record<string, number> };

/** salesdaily.csv: `datum` (M/D/YYYY) + one column per ATC code; other columns ignored. */
function readSales(path: string): Day[] {
  const [header, ...lines] = readFileSync(path, 'utf8').trim().split(/\r?\n/);
  const cols = header.split(',');
  return lines.map((line) => {
    const cells = line.split(',');
    const [m, d, y] = cells[cols.indexOf('datum')].split('/').map(Number);
    const units = Object.fromEntries(
      Object.keys(CATEGORIES).map((code) => [
        code,
        Number(cells[cols.indexOf(code)]) || 0,
      ]),
    );
    return { date: Date.UTC(y, m - 1, d), units };
  });
}

async function main() {
  const ownerEmail = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
  if (!ownerEmail)
    throw new Error(
      'Set SEED_OWNER_EMAIL in .env to a user who has registered in the app.',
    );
  const csvPath = resolve(
    process.env.SEED_SALES_CSV ?? '../ml-service/data/salesdaily.csv',
  );

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const inventory = app.get(InventoryService);
    const pharmaciesService = app.get(PharmaciesService);

    let history: Day[] = [];
    if (existsSync(csvPath))
      history = readSales(csvPath).sort((a, b) => a.date - b.date);
    else console.warn(`! ${csvPath} not found: skipping sales history`);

    // The last history day lands exactly on yesterday: forecasts read the most recent days, so a gap would look
    // like zero sales. (Whole-week shifts kept weekdays aligned but left up to 6 empty days.)
    const yesterday = todayUtc() - DAY;
    const shiftDays = history.length
      ? Math.round((yesterday - history.at(-1)!.date) / DAY)
      : 0;
    const shift = shiftDays * DAY;

    // Average daily units per category -> minStock (~1 week of demand) and batch sizes.
    const avg = Object.fromEntries(
      Object.keys(CATEGORIES).map((code) => [
        code,
        history.length
          ? history.reduce((s, d) => s + d.units[code], 0) / history.length
          : 5,
      ]),
    );

    const summary = await app.get(Transactions).run(async (tx) => {
      const owner = await tx.query.users.findFirst({
        where: eq(users.email, ownerEmail),
      });
      if (!owner)
        throw new Error(
          `No user ${ownerEmail}: register it in the app first, then re-run.`,
        );

      await tx.delete(organizations).where(eq(organizations.name, DEMO_ORG)); // cascades to its members and transfers
      await tx.delete(pharmacies).where(
        inArray(
          pharmacies.name,
          LOCATIONS.map((l) => l.name),
        ),
      ); // cascades to everything inside
      // Recreate the demo accounts with new ids: an older row with the same email (and any token or
      // membership it had) must not inherit the seeded roles. Every FK to users is cascade or set null.
      if (process.env.SEED_PASSWORD) await tx.delete(users).where(sql`${users.email} like '%@demo.local'`);
      const seeded: {
        pharmacyId: string;
        name: string;
        medicines: number;
        batches: number;
        sales: number;
        saleItems: number;
      }[] = [];
      for (const loc of LOCATIONS) {
        const pharmacy = await pharmaciesService.createWithOwner(
          owner.id,
          {
            name: loc.name,
            address: loc.address,
            timezone: 'Africa/Tunis', // matches the default TND currency; UTC would show times an hour off
          },
          tx,
        );

        if (process.env.SEED_PASSWORD) {
          const passwordHash = await argon2.hash(process.env.SEED_PASSWORD);
          const roles = {
            'owner@demo.local': 'owner', // a known-password owner for demos and browser tests
            'pharmacist@demo.local': 'pharmacist',
            'staff@demo.local': 'staff',
          } as const;
          await tx
            .insert(users)
            .values(
              Object.keys(roles).map((email) => ({
                email,
                passwordHash,
                fullName: `Demo ${roles[email as keyof typeof roles]}`,
              })),
            )
            // always reset to SEED_PASSWORD, so a pre-existing account with that email can't keep its own password
            .onConflictDoUpdate({ target: users.email, set: { passwordHash: sql`excluded.password_hash` } });
          const roleUsers = await tx
            .select()
            .from(users)
            .where(inArray(users.email, Object.keys(roles)));
          await tx.insert(pharmacyMembers).values(
            roleUsers
              .filter(
                (u) =>
                  loc.name === DEMO_NAME ||
                  roles[u.email as keyof typeof roles] !== 'staff',
              ) // the branch: owner and pharmacist only
              .map((u) => ({
                pharmacyId: pharmacy.id,
                userId: u.id,
                role: roles[u.email as keyof typeof roles],
              })),
          );
        }

        const medicineIds: Record<string, string> = {};
        let batchCount = 0;
        const codes = Object.keys(CATEGORIES);
        for (const [i, code] of codes.entries()) {
          const daily = avg[code] * loc.scale;
          const minStock = Math.max(1, Math.ceil(7 * daily));
          const [medicine] = await tx
            .insert(medicines)
            .values({
              pharmacyId: pharmacy.id,
              name: `${code} · ${CATEGORIES[code]}`,
              atcCode: code,
              minStock,
              sellingPrice: Math.round(UNIT_COST[code] * 1.35 * 1000) / 1000, // made-up 35% markup, 7% VAT included
              taxRate: 7,
            })
            .returning();
          medicineIds[code] = medicine.id;

          const healthy = {
            days: 180 + i * 50,
            qty: Math.ceil(daily * 60) + minStock,
          }; // 6–18 months out
          const plan = {
            healthy: [healthy],
            'expired-on-shelf': [
              { days: -10, qty: Math.ceil(daily * 5) + 3 },
              healthy,
            ],
            'expiring-soon': [
              { days: 20, qty: Math.ceil(daily * 30) + minStock },
            ],
            'below-min': [
              { days: 240, qty: Math.max(1, Math.floor(minStock / 2)) },
            ],
            'out-of-stock': [],
            surplus: [{ days: 300, qty: Math.ceil(daily * 150) + minStock }], // ~5 months: well above its own target
          }[loc.scenario[code] ?? 'healthy'];

          for (const [n, b] of plan.entries()) {
            // Inserted empty, then filled by a receive movement, so stock = sum of movements.
            const [batch] = await tx
              .insert(batches)
              .values({
                medicineId: medicine.id,
                batchNumber: `${loc.prefix}-${code}-${n + 1}`,
                expiryDate: isoDate(todayUtc() + b.days * DAY),
                quantity: 0,
                unitCost: UNIT_COST[code].toFixed(2),
              })
              .returning();
            await inventory.move(
              {
                pharmacyId: pharmacy.id,
                batchId: batch.id,
                type: 'receive',
                quantity: b.qty,
                reason: 'Demo seed',
                userId: owner.id,
              },
              tx,
            );
            batchCount++;
          }
        }

        // Imported history: sales + items only. No batches, no stock movements.
        let itemCount = 0;
        for (let start = 0; start < history.length; start += 500) {
          const chunk = history
            .slice(start, start + 500)
            .map((d) => ({ id: randomUUID(), ...d }));
          await tx.insert(sales).values(
            chunk.map((d) => ({
              id: d.id,
              pharmacyId: pharmacy.id,
              userId: null,
              source: 'import' as const,
              soldAt: new Date(d.date + shift + 12 * 3_600_000),
            })),
          );
          const items = chunk.flatMap((d) =>
            codes
              .map((code) => ({
                saleId: d.id,
                medicineId: medicineIds[code],
                quantity: round2(d.units[code] * loc.scale), // the branch: same pattern, 40% of the volume
              }))
              .filter((item) => item.quantity > 0),
          );
          for (let j = 0; j < items.length; j += 2000)
            await tx.insert(saleItems).values(items.slice(j, j + 2000));
          itemCount += items.length;
        }

        seeded.push({
          pharmacyId: pharmacy.id,
          name: loc.name,
          medicines: codes.length,
          batches: batchCount,
          sales: history.length,
          saleItems: itemCount,
        });
      }

      // Phase 15: both locations in one organization; the owner is org_admin (+ a read-only org_viewer)
      const [org] = await tx
        .insert(organizations)
        .values({ name: DEMO_ORG, createdBy: owner.id })
        .returning();
      await tx
        .update(pharmacies)
        .set({ organizationId: org.id })
        .where(
          inArray(
            pharmacies.id,
            seeded.map((s) => s.pharmacyId),
          ),
        );
      await tx
        .insert(organizationMembers)
        .values({
          organizationId: org.id,
          userId: owner.id,
          role: 'org_admin',
        });
      if (process.env.SEED_PASSWORD) {
        await tx
          .insert(users)
          .values({
            email: 'orgviewer@demo.local',
            passwordHash: await argon2.hash(process.env.SEED_PASSWORD),
            fullName: 'Demo org viewer',
          })
          // always reset to SEED_PASSWORD, so a pre-existing account with that email can't keep its own password
          .onConflictDoUpdate({ target: users.email, set: { passwordHash: sql`excluded.password_hash` } });
        const viewer = await tx.query.users.findFirst({
          where: eq(users.email, 'orgviewer@demo.local'),
        });
        const demoOwner = await tx.query.users.findFirst({
          where: eq(users.email, 'owner@demo.local'),
        });
        await tx
          .insert(organizationMembers)
          .values({ organizationId: org.id, userId: demoOwner!.id, role: 'org_admin' });
        await tx
          .insert(organizationMembers)
          .values({
            organizationId: org.id,
            userId: viewer!.id,
            role: 'org_viewer',
          });
        // the app shell needs one pharmacy to open: staff at the branch only, yet the org page shows both locations
        await tx.insert(pharmacyMembers).values({
          pharmacyId: seeded.find((s) => s.name === BRANCH_NAME)!.pharmacyId,
          userId: viewer!.id,
          role: 'staff',
        });
      }
      return { organizationId: org.id, pharmacies: seeded };
    });

    console.log('Demo pharmacies seeded:', {
      ...summary,
      historyRange: history.length
        ? `${isoDate(history[0].date + shift)} → ${isoDate(history.at(-1)!.date + shift)}`
        : 'none',
      shiftDays,
    });
  } finally {
    await app.close();
  }
}

main().catch((err: Error) => {
  console.error(`Seed failed: ${err.message}`);
  process.exit(1);
});
