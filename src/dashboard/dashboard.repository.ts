import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';

// Plain SQL aggregates (plans/phase-05): no extra tables, no caching.
// Days are UTC: current_date is the DB's date and the Postgres container runs in UTC.
// "Stock" = batches still usable (expiry_date >= current_date), same rule as batchIsUsable.

const n = (v: unknown) => Number(v ?? 0);

/** Per non-deleted medicine: usable stock. Used by stats and alerts. */
const medicineStock = (pharmacyId: string) => sql`
  select m.id, m.name, m.min_stock,
         coalesce(sum(b.quantity) filter (where b.expiry_date >= current_date), 0) as stock
  from medicines m
  left join batches b on b.medicine_id = m.id
  where m.pharmacy_id = ${pharmacyId} and m.deleted_at is null
  group by m.id`;

@Injectable()
export class DashboardRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async stats(pharmacyId: string, warningDays: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      with med as (${medicineStock(pharmacyId)}),
      bat as (
        select b.quantity, b.unit_cost, b.expiry_date
        from batches b join medicines m on m.id = b.medicine_id
        where m.pharmacy_id = ${pharmacyId} and m.deleted_at is null and b.quantity > 0),
      sal as (
        select s.sold_at, (select sum(i.quantity) from sale_items i where i.sale_id = s.id) as units
        from sales s
        where s.pharmacy_id = ${pharmacyId} and s.voided_at is null and s.sold_at >= current_date - 6)
      select
        (select count(*) from med) as medicines,
        (select round(coalesce(sum(stock), 0), 2) from med) as units_in_stock,
        (select count(*) from med where stock > 0 and stock < min_stock) as low_stock,
        (select count(*) from med where stock = 0) as out_of_stock,
        (select count(*) from bat where expiry_date between current_date and current_date + ${warningDays}::int) as expiring_soon,
        (select count(*) from bat where expiry_date < current_date) as expired,
        (select count(*) from sal where sold_at >= current_date) as sales_today,
        (select round(coalesce(sum(units), 0), 2) from sal where sold_at >= current_date) as units_today,
        (select count(*) from sal) as sales_7,
        (select round(coalesce(sum(units), 0), 2) from sal) as units_7,
        (select round(coalesce(sum(quantity * unit_cost), 0), 2) from bat
          where expiry_date >= current_date and unit_cost is not null) as inventory_value,
        (select count(*) from bat where expiry_date >= current_date and unit_cost is null) as batches_without_cost`);
    const r = rows[0];
    return {
      medicines: n(r.medicines),
      unitsInStock: n(r.units_in_stock),
      lowStock: n(r.low_stock),
      outOfStock: n(r.out_of_stock),
      expiringSoon: n(r.expiring_soon),
      expired: n(r.expired),
      salesToday: { sales: n(r.sales_today), units: n(r.units_today) },
      salesLast7Days: { sales: n(r.sales_7), units: n(r.units_7) },
      inventoryValue: { value: n(r.inventory_value), batchesWithoutCost: n(r.batches_without_cost) },
    };
  }

  /** Medicines out of stock (stock = 0) or low (0 < stock < min_stock). */
  async stockAlerts(pharmacyId: string, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      select * from (${medicineStock(pharmacyId)}) med
      where stock = 0 or stock < min_stock`);
    return rows.map((r) => ({
      medicineId: r.id as string,
      medicineName: r.name as string,
      stock: n(r.stock),
      minStock: n(r.min_stock),
    }));
  }

  /** Window = today + the (days - 1) previous days. Deleted medicines left out. */
  async topSellers(pharmacyId: string, days: number, limit: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      select m.id, m.name, round(sum(i.quantity), 2) as units
      from sale_items i
      join sales s on s.id = i.sale_id
      join medicines m on m.id = i.medicine_id
      where s.pharmacy_id = ${pharmacyId} and s.voided_at is null and m.deleted_at is null
        and s.sold_at >= current_date - (${days}::int - 1)
      group by m.id, m.name
      order by units desc, m.name
      limit ${limit}`);
    return rows.map((r) => ({ medicineId: r.id as string, name: r.name as string, units: n(r.units) }));
  }

  /** Daily stock in (Σ positive movements) / out (Σ |negative|); days without movements omitted. */
  async movements(pharmacyId: string, days: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      select to_char(mv.created_at at time zone 'UTC', 'YYYY-MM-DD') as date,
             round(coalesce(sum(mv.quantity) filter (where mv.quantity > 0), 0), 2) as in_units,
             round(coalesce(sum(-mv.quantity) filter (where mv.quantity < 0), 0), 2) as out_units
      from stock_movements mv
      join batches b on b.id = mv.batch_id
      join medicines m on m.id = b.medicine_id
      where m.pharmacy_id = ${pharmacyId} and mv.created_at >= current_date - (${days}::int - 1)
      group by 1
      order by 1`);
    return rows.map((r) => ({ date: r.date as string, in: n(r.in_units), out: n(r.out_units) }));
  }
}
