import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';

// Plain SQL aggregates (plans/phase-05): no extra tables, no caching.
// Days are the pharmacy's own (pharmacies.timezone), via the SQL functions from migration 0010.
// "Stock" = batches still usable (expiry_date >= today, not recalled), same rule as batchIsUsable.

const n = (v: unknown) => Number(v ?? 0);
const today = (p: string) => sql`pharmacy_today(${p})`;
/** Start of the day `daysAgo` days before today, as an instant (for timestamptz columns). */
const dayStart = (p: string, daysAgo: number | SQL = 0) =>
  sql`pharmacy_day_start(${p}, pharmacy_today(${p}) - (${daysAgo})::int)`;

/** Per non-deleted medicine: usable stock. Used by stats and alerts. */
const medicineStock = (pharmacyId: string) => sql`
  select m.id, m.name, m.min_stock,
         coalesce(sum(b.quantity) filter (where b.expiry_date >= ${today(pharmacyId)} and b.recalled_at is null), 0) as stock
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
        select b.quantity, b.unit_cost, b.expiry_date, b.recalled_at
        from batches b join medicines m on m.id = b.medicine_id
        where m.pharmacy_id = ${pharmacyId} and m.deleted_at is null and b.quantity > 0),
      sal as (
        select s.sold_at, (select sum(i.quantity) from sale_items i where i.sale_id = s.id) as units,
               (select sum(coalesce(i.gross - coalesce(i.discount, 0), i.quantity * i.unit_price)) from sale_items i where i.sale_id = s.id) as revenue
        from sales s
        where s.pharmacy_id = ${pharmacyId} and s.voided_at is null and s.sold_at >= ${dayStart(pharmacyId, 6)})
      select
        (select count(*) from med) as medicines,
        (select round(coalesce(sum(stock), 0), 2) from med) as units_in_stock,
        (select count(*) from med where stock > 0 and stock < min_stock) as low_stock,
        (select count(*) from med where stock = 0) as out_of_stock,
        (select count(*) from bat where expiry_date between ${today(pharmacyId)} and ${today(pharmacyId)} + ${warningDays}::int) as expiring_soon,
        (select count(*) from bat where expiry_date < ${today(pharmacyId)}) as expired,
        (select count(*) from sal where sold_at >= ${dayStart(pharmacyId)}) as sales_today,
        (select round(coalesce(sum(units), 0), 2) from sal where sold_at >= ${dayStart(pharmacyId)}) as units_today,
        (select round(coalesce(sum(revenue), 0), 3) from sal where sold_at >= ${dayStart(pharmacyId)}) as revenue_today,
        (select count(*) from sal) as sales_7,
        (select round(coalesce(sum(units), 0), 2) from sal) as units_7,
        (select round(coalesce(sum(revenue), 0), 3) from sal) as revenue_7,
        (select round(coalesce(sum(quantity * unit_cost), 0), 2) from bat
          where expiry_date >= ${today(pharmacyId)} and recalled_at is null and unit_cost is not null) as inventory_value,
        (select count(*) from bat where expiry_date >= ${today(pharmacyId)} and recalled_at is null and unit_cost is null) as batches_without_cost`);
    const r = rows[0];
    return {
      medicines: n(r.medicines),
      unitsInStock: n(r.units_in_stock),
      lowStock: n(r.low_stock),
      outOfStock: n(r.out_of_stock),
      expiringSoon: n(r.expiring_soon),
      expired: n(r.expired),
      salesToday: {
        sales: n(r.sales_today),
        units: n(r.units_today),
        revenue: n(r.revenue_today),
      },
      salesLast7Days: {
        sales: n(r.sales_7),
        units: n(r.units_7),
        revenue: n(r.revenue_7),
      },
      inventoryValue: {
        value: n(r.inventory_value),
        batchesWithoutCost: n(r.batches_without_cost),
      },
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

  /** Lines of sent orders whose expected day (pharmacy-local) is over: one row per order line. */
  async lateOrderLines(pharmacyId: string, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      select po.id as order_id, s.name as supplier_name, m.id as medicine_id, m.name as medicine_name, i.quantity,
             to_char(po.expected_at at time zone p.timezone, 'YYYY-MM-DD') as expected_date,
             ${today(pharmacyId)} - (po.expected_at at time zone p.timezone)::date as days_late
      from purchase_orders po
      join pharmacies p on p.id = po.pharmacy_id
      join purchase_order_items i on i.purchase_order_id = po.id
      join medicines m on m.id = i.medicine_id
      left join suppliers s on s.id = po.supplier_id
      where po.pharmacy_id = ${pharmacyId} and po.status = 'sent' and m.deleted_at is null
        and po.expected_at < ${dayStart(pharmacyId)}`);
    return rows.map((r) => ({
      orderId: r.order_id as string,
      supplierName: (r.supplier_name as string | null) ?? null,
      medicineId: r.medicine_id as string,
      medicineName: r.medicine_name as string,
      quantity: n(r.quantity),
      expectedDate: r.expected_date as string,
      days: n(r.days_late),
    }));
  }

  /** Window = today + the (days - 1) previous days. Deleted medicines left out. */
  async topSellers(
    pharmacyId: string,
    days: number,
    limit: number,
    tx: Executor = this.db,
  ) {
    const { rows } = await tx.execute(sql`
      select m.id, m.name, round(sum(i.quantity), 2) as units
      from sale_items i
      join sales s on s.id = i.sale_id
      join medicines m on m.id = i.medicine_id
      where s.pharmacy_id = ${pharmacyId} and s.voided_at is null and m.deleted_at is null
        and s.sold_at >= ${dayStart(pharmacyId, sql`${days}::int - 1`)}
      group by m.id, m.name
      order by units desc, m.name
      limit ${limit}`);
    return rows.map((r) => ({
      medicineId: r.id as string,
      name: r.name as string,
      units: n(r.units),
    }));
  }

  /** Daily stock in (Σ positive movements) / out (Σ |negative|); days without movements omitted. */
  async movements(pharmacyId: string, days: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      select to_char(mv.created_at at time zone (select timezone from pharmacies where id = ${pharmacyId}), 'YYYY-MM-DD') as date,
             round(coalesce(sum(mv.quantity) filter (where mv.quantity > 0), 0), 2) as in_units,
             round(coalesce(sum(-mv.quantity) filter (where mv.quantity < 0), 0), 2) as out_units
      from stock_movements mv
      join batches b on b.id = mv.batch_id
      join medicines m on m.id = b.medicine_id
      where m.pharmacy_id = ${pharmacyId} and mv.created_at >= ${dayStart(pharmacyId, sql`${days}::int - 1`)}
      group by 1
      order by 1`);
    return rows.map((r) => ({
      date: r.date as string,
      in: n(r.in_units),
      out: n(r.out_units),
    }));
  }
}
