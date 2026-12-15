/**
 * Second demo pharmacy: `pnpm db:seed:indonesia`. Rebuilds ONLY the pharmacy named DEMO_NAME, in one transaction.
 * Real 2015 sales of one Indonesian pharmacy: "Retail sales dataset of a pharmacy in Indonesia",
 * Gustriansyah, Mendeley Data, doi:10.17632/2ym7v78wtd.1, CC BY 4.0. Stock, batches and expiry dates are generated.
 * Env: SEED_OWNER_EMAIL (required, an already-registered user),
 * SEED_INDONESIA_SQL (default ../ml-service/data/indonesia/sales.sql).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { ForecastingService } from '../forecasting/forecasting.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { Transactions } from './db.module.js';
import {
  batches,
  medicines,
  pharmacies,
  saleItems,
  sales,
  suppliers,
  users,
} from './schema.js';

const DEMO_NAME = 'Demo Pharmacy Indonesia (example data)';
const ADDRESS =
  'Real 2015 sales of a pharmacy in Indonesia (Mendeley Data, CC BY 4.0) · prices in IDR · stock is generated';
const MIN_SALE_DAYS = 100; // products sold on fewer days are left out: too sparse to forecast, and they bloat the demo
const DAY = 86_400_000;

const FORMS: Record<string, string> = {
  tab: 'tablet',
  tablet: 'tablet',
  kaps: 'capsule',
  cap: 'capsule',
  kapsul: 'capsule',
  amp: 'ampoule',
  vial: 'vial',
  fls: 'bottle',
  btl: 'bottle',
  tube: 'tube',
  pcs: 'piece',
  sach: 'sachet',
  supp: 'suppository',
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const todayUtc = () =>
  Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  );
const median = (xs: number[]) =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** One `('a', 1, NULL)` row of a MariaDB dump -> fields (strings, or null for NULL). */
function parseRow(s: string): (string | null)[] {
  const out: (string | null)[] = [];
  let i = 0;
  while (i < s.length) {
    while (s[i] === ' ') i++;
    if (s[i] === "'") {
      let v = '';
      for (i++; i < s.length && s[i] !== "'"; i++)
        v += s[i] === '\\' ? s[++i] : s[i];
      out.push(v);
      i = s.indexOf(',', i + 1);
    } else {
      const end = s.indexOf(',', i);
      const raw = s.slice(i, end === -1 ? undefined : end).trim();
      out.push(raw === 'NULL' ? null : raw);
      i = end;
    }
    if (i === -1) break;
    i++;
  }
  return out;
}

/** Rows of each INSERT in the dump, by table. The dump puts one row per line. */
function readDump(path: string) {
  const tables: Record<string, (string | null)[][]> = {};
  let table = '';
  for (const line of readFileSync(path, 'latin1').split(/\r?\n/)) {
    if (line.startsWith('INSERT INTO `')) table = line.split('`')[1];
    else if (table && line.startsWith('\t(') && /\)[,;]$/.test(line))
      (tables[table] ??= []).push(parseRow(line.slice(2, -2)));
  }
  return tables;
}

/** Some catalog names contain a comma, which split them into the unit column on export; glue them back. */
function cleanProduct(name: string, unit: string, maker: string) {
  if (/^[A-Za-z]+$/.test(unit.trim())) {
    return {
      name: name.trim(),
      form: FORMS[unit.trim().toLowerCase()] ?? unit.trim().toLowerCase(),
      maker: maker.trim() || null,
    };
  }
  const glued = `${name.trim()}${unit.trim() ? `, ${unit.trim().replace(/,$/, '')}` : ''}`;
  return {
    name: glued,
    form:
      FORMS[maker.trim().toLowerCase()] ?? (maker.trim().toLowerCase() || null),
    maker: null,
  };
}

async function main() {
  const ownerEmail = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
  if (!ownerEmail)
    throw new Error(
      'Set SEED_OWNER_EMAIL in .env to a user who has registered in the app.',
    );
  const sqlPath = resolve(
    process.env.SEED_INDONESIA_SQL ?? '../ml-service/data/indonesia/sales.sql',
  );
  if (!existsSync(sqlPath))
    throw new Error(
      `${sqlPath} not found: download the dataset first (see ml-service/README.md).`,
    );

  const dump = readDump(sqlPath);
  const catalog = new Map(
    dump.ms_product.map(([code, name, unit, maker]) => [
      code!,
      cleanProduct(name ?? '', unit ?? '', maker ?? ''),
    ]),
  );
  const times = new Map(dump.ms_sales.map((r) => [r[0]!, r[5] ?? '12:00:00']));
  // transaction: NO_RESEP, TGL, KD_CUST, KD_OBAT, QTY, HNA (cost), HJ (price). Returns (qty <= 0) are left out.
  const lines = dump.transaction
    .map(([receipt, date, , code, qty, cost, price]) => ({
      receipt: receipt!,
      date: date!,
      code: code!,
      qty: round2(Number(qty)),
      cost: Number(cost),
      price: round2(Number(price)),
    }))
    .filter((l) => l.qty > 0 && catalog.has(l.code));

  const saleDays = new Map<string, Set<string>>();
  for (const l of lines)
    (saleDays.get(l.code) ?? saleDays.set(l.code, new Set()).get(l.code)!).add(
      l.date,
    );
  const chosen = [...saleDays]
    .filter(([, d]) => d.size >= MIN_SALE_DAYS)
    .map(([code]) => code)
    .sort((a, b) => catalog.get(a)!.name.localeCompare(catalog.get(b)!.name));
  const kept = lines.filter((l) => saleDays.get(l.code)!.size >= MIN_SALE_DAYS);
  const byProduct = new Map<string, typeof kept>();
  for (const l of kept)
    (byProduct.get(l.code) ?? byProduct.set(l.code, []).get(l.code)!).push(l);

  // The last day of 2015 lands exactly on yesterday: forecasts read the most recent days, so a gap would look like zero sales.
  const last = Date.parse(kept.reduce((m, l) => (l.date > m ? l.date : m), ''));
  const shift = todayUtc() - DAY - last;
  const recentFrom = isoDate(last - 27 * DAY); // stock is sized on the last 28 days, like a pharmacy restocking for current demand

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const inventory = app.get(InventoryService);
    const summary = await app.get(Transactions).run(async (tx) => {
      const owner = await tx.query.users.findFirst({
        where: eq(users.email, ownerEmail),
      });
      if (!owner)
        throw new Error(
          `No user ${ownerEmail}: register it in the app first, then re-run.`,
        );

      await tx.delete(pharmacies).where(eq(pharmacies.name, DEMO_NAME)); // cascades to everything inside
      const pharmacy = await app
        .get(PharmaciesService)
        .createWithOwner(
          owner.id,
          { name: DEMO_NAME, address: ADDRESS, currency: 'IDR' }, // stays UTC: receipt times are stored as local wall time with a Z
          tx,
        );

      const makers = [
        ...new Set(
          chosen
            .map((c) => catalog.get(c)!.maker)
            .filter((m): m is string => !!m),
        ),
      ].sort();
      if (makers.length)
        await tx
          .insert(suppliers)
          .values(makers.map((name) => ({ pharmacyId: pharmacy.id, name })));

      const ids = new Map<string, string>();
      let batchCount = 0;
      for (const [i, code] of chosen.entries()) {
        const p = catalog.get(code)!;
        const own = byProduct.get(code)!;
        const daily = Math.max(
          0.1,
          own
            .filter((l) => l.date >= recentFrom)
            .reduce((s, l) => s + l.qty, 0) / 28,
        );
        const minStock = Math.max(1, Math.ceil(7 * daily));
        const [medicine] = await tx
          .insert(medicines)
          // selling price = its last real price in the data
          .values({
            pharmacyId: pharmacy.id,
            name: p.name,
            form: p.form,
            minStock,
            sellingPrice: own.reduce((a, b) => (b.date >= a.date ? b : a))
              .price,
          })
          .returning();
        ids.set(code, medicine.id);

        // A spread of situations so every badge and some reorder suggestions show up; most medicines are healthy.
        const cover = 25 + ((i * 37) % 120); // 25–144 days of demand on the shelf
        // expires well after it sells, so expiry risk only shows where a scenario puts it
        const healthy = {
          days: Math.max(120 + ((i * 53) % 420), Math.ceil(cover * 1.5)),
          qty: Math.ceil(daily * cover),
        };
        const plan = [
          [], // out of stock
          [{ days: 300, qty: Math.max(1, Math.floor(minStock / 2)) }], // below minimum
          [{ days: 25, qty: Math.ceil(daily * 45) + minStock }], // expiring soon, more than will sell
          [{ days: -12, qty: Math.ceil(daily * 4) + 2 }, healthy], // expired batch still on the shelf
        ][i % 25] ?? [healthy];
        const unitCost = median(own.map((l) => l.cost).filter((c) => c > 0));

        for (const [n, b] of plan.entries()) {
          // Inserted empty, then filled by a receive movement, so stock = sum of movements.
          const [batch] = await tx
            .insert(batches)
            .values({
              medicineId: medicine.id,
              batchNumber: `ID-${code}-${n + 1}`,
              expiryDate: isoDate(todayUtc() + b.days * DAY),
              quantity: 0,
              unitCost: unitCost ? round2(unitCost).toFixed(2) : null,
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

      // Imported history: one sale per receipt at its real time, items only for the chosen medicines. No stock change.
      const receipts = new Map<string, { date: string; items: typeof kept }>();
      for (const l of kept)
        (
          receipts.get(l.receipt) ??
          receipts.set(l.receipt, { date: l.date, items: [] }).get(l.receipt)!
        ).items.push(l);
      const all = [...receipts].map(([receipt, r]) => ({
        id: randomUUID(),
        receipt,
        ...r,
      }));
      for (let start = 0; start < all.length; start += 2000) {
        const chunk = all.slice(start, start + 2000);
        await tx.insert(sales).values(
          chunk.map((r) => ({
            id: r.id,
            pharmacyId: pharmacy.id,
            userId: null,
            source: 'import' as const,
            soldAt: new Date(
              Date.parse(`${r.date}T${times.get(r.receipt) ?? '12:00:00'}Z`) +
                shift,
            ),
          })),
        );
        const items = chunk.flatMap((r) =>
          r.items.map((l) => ({
            saleId: r.id,
            medicineId: ids.get(l.code)!,
            quantity: l.qty,
            unitPrice: l.price,
          })),
        );
        for (let j = 0; j < items.length; j += 5000)
          await tx.insert(saleItems).values(items.slice(j, j + 5000));
      }

      return {
        medicineIds: [...ids.values()],
        pharmacyId: pharmacy.id,
        medicines: chosen.length,
        suppliers: makers.length,
        batches: batchCount,
        sales: all.length,
        saleItems: kept.length,
      };
    });

    const { medicineIds, ...counts } = summary;
    console.log('Indonesia demo pharmacy seeded:', {
      ...counts,
      historyRange: `${isoDate(Date.parse('2015-01-01') + shift)} → ${isoDate(last + shift)}`,
    });

    // Forecasts so the replenishment page isn't empty. Needs ml-service running; otherwise press "Refresh forecasts" later.
    let ok = 0;
    for (const id of medicineIds) {
      if (
        !(await app.get(ForecastingService).regenerate(summary.pharmacyId, id))
          .error
      )
        ok++;
    }
    console.log(
      `Forecasts: ${ok} of ${summary.medicines} generated${ok ? '' : ' (is ml-service running?)'}`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err: Error) => {
  console.error('Seed failed:', err.message || err);
  process.exit(1);
});
