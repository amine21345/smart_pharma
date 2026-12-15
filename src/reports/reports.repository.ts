import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';

// Plain SQL aggregates, like the dashboard (plans/phase-19). Dates are pharmacy-local days, inclusive.
// Revenue = what was paid (after discounts, tax included) unless a column says "ex tax".

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const nOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const tz = (p: string) => sql`(select timezone from pharmacies where id = ${p})`;
/** `col` falls in [from, to] (pharmacy-local days). */
const inRange = (col: SQL, p: string, from: string, to: string) =>
  sql`${col} >= pharmacy_day_start(${p}, ${from}::date) and ${col} < pharmacy_day_start(${p}, ${to}::date + 1)`;
/** What a sale line brought in, tax included (imported history: quantity × price). */
const paid = sql`coalesce(i.gross - coalesce(i.discount, 0), i.quantity * i.unit_price, 0)`;
const exTax = (amount: SQL) => sql`(${amount}) * 100 / (100 + coalesce(i.tax_rate, 0))`;

export type Range = { from: string; to: string };
export type SalesGroup = 'day' | 'week' | 'month' | 'medicine' | 'user' | 'payment';
export type LossGroup = 'category' | 'medicine';

@Injectable()
export class ReportsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async rows(query: SQL) {
    return (await this.db.execute(query)).rows;
  }

  /** One row per group: sales, units, revenue, tax, discounts, then returns made in the period. */
  async sales(p: string, { from, to }: Range, by: SalesGroup) {
    if (by === 'payment') return this.payments(p, { from, to });
    const keys: Record<Exclude<SalesGroup, 'payment'>, { key: SQL; label: SQL }> = {
      day: { key: sql`to_char(f.at at time zone ${tz(p)}, 'YYYY-MM-DD')`, label: sql`null` },
      week: { key: sql`to_char(date_trunc('week', f.at at time zone ${tz(p)}), 'YYYY-MM-DD')`, label: sql`null` },
      month: { key: sql`to_char(date_trunc('month', f.at at time zone ${tz(p)}), 'YYYY-MM')`, label: sql`null` },
      medicine: { key: sql`f.medicine_id::text`, label: sql`max(m.name)` },
      user: { key: sql`coalesce(f.user_id::text, 'none')`, label: sql`coalesce(max(u.full_name), 'Imported history')` },
    };
    const { key, label } = keys[by];
    const rows = await this.rows(sql`
      with f as (
        select s.id as sale_id, s.sold_at as at, s.user_id, i.medicine_id, i.quantity as units,
               ${paid} as revenue, coalesce(i.discount, 0) as discount, ${paid} - ${exTax(paid)} as tax,
               0::numeric as refunds, 0::numeric as returned_units
        from sale_items i join sales s on s.id = i.sale_id
        where s.pharmacy_id = ${p} and s.voided_at is null and ${inRange(sql`s.sold_at`, p, from, to)}
        union all
        select null, r.created_at, r.user_id, i.medicine_id, 0, 0, 0, 0, ri.amount, ri.quantity
        from sale_return_items ri
        join sale_returns r on r.id = ri.return_id
        join sale_items i on i.id = ri.sale_item_id
        join sales s on s.id = r.sale_id
        where s.pharmacy_id = ${p} and ${inRange(sql`r.created_at`, p, from, to)})
      select ${key} as key, ${label} as label,
             count(distinct f.sale_id) as sales, round(sum(f.units), 2) as units,
             round(sum(f.revenue), 3) as revenue, round(sum(f.tax), 3) as tax, round(sum(f.discount), 3) as discounts,
             round(sum(f.refunds), 3) as refunds, round(sum(f.returned_units), 2) as returned_units
      from f
      left join medicines m on m.id = f.medicine_id
      left join users u on u.id = f.user_id
      group by 1
      order by ${by === 'medicine' || by === 'user' ? sql`revenue desc nulls last` : sql`1`}`);
    return rows.map((r) => ({
      key: String(r.key),
      label: (r.label as string | null) ?? String(r.key),
      sales: n(r.sales),
      units: n(r.units),
      revenue: n(r.revenue),
      tax: n(r.tax),
      discounts: n(r.discounts),
      refunds: n(r.refunds),
      returnedUnits: n(r.returned_units),
      net: Math.round((n(r.revenue) - n(r.refunds)) * 1000) / 1000,
    }));
  }

  /** Money in per payment method; sales without payments (quick sales, history) as "not recorded". */
  private async payments(p: string, { from, to }: Range) {
    const rows = await this.rows(sql`
      with f as (
        select pm.method, s.id as sale_id, pm.amount as revenue, 0::numeric as refunds
        from payments pm join sales s on s.id = pm.sale_id
        where s.pharmacy_id = ${p} and s.voided_at is null and ${inRange(sql`s.sold_at`, p, from, to)}
        union all
        select 'not recorded', s.id, (select sum(${paid}) from sale_items i where i.sale_id = s.id), 0
        from sales s
        where s.pharmacy_id = ${p} and s.voided_at is null and ${inRange(sql`s.sold_at`, p, from, to)}
          and not exists (select 1 from payments pm where pm.sale_id = s.id)
        union all
        select r.refund_method, null, 0, r.refund_amount
        from sale_returns r join sales s on s.id = r.sale_id
        where s.pharmacy_id = ${p} and ${inRange(sql`r.created_at`, p, from, to)})
      select method, count(distinct sale_id) as sales, round(sum(revenue), 3) as revenue, round(sum(refunds), 3) as refunds
      from f group by 1 order by revenue desc`);
    return rows.map((r) => ({
      key: String(r.method),
      label: String(r.method),
      sales: n(r.sales),
      units: null,
      revenue: n(r.revenue),
      tax: null,
      discounts: null,
      refunds: n(r.refunds),
      returnedUnits: null,
      net: Math.round((n(r.revenue) - n(r.refunds)) * 1000) / 1000,
    }));
  }

  /**
   * Gross margin per medicine, ex tax: revenue − cost of the batches actually sold (FEFO links each line
   * to its batch). Returns in the period take their revenue back, and their cost too when restocked.
   * Lines whose batch has no cost (or no batch: imported history) are reported apart, never guessed.
   */
  async margin(p: string, { from, to }: Range) {
    const rows = await this.rows(sql`
      with f as (
        select i.medicine_id, i.quantity as units, ${exTax(paid)} as revenue,
               i.quantity * b.unit_cost as cost, b.unit_cost is null as uncosted
        from sale_items i join sales s on s.id = i.sale_id left join batches b on b.id = i.batch_id
        where s.pharmacy_id = ${p} and s.voided_at is null and ${inRange(sql`s.sold_at`, p, from, to)}
        union all
        select i.medicine_id, -ri.quantity, -${exTax(sql`ri.amount`)},
               case when ri.restock then -ri.quantity * b.unit_cost else 0 end, b.unit_cost is null
        from sale_return_items ri
        join sale_returns r on r.id = ri.return_id
        join sale_items i on i.id = ri.sale_item_id
        join sales s on s.id = r.sale_id
        left join batches b on b.id = i.batch_id
        where s.pharmacy_id = ${p} and ${inRange(sql`r.created_at`, p, from, to)})
      select f.medicine_id, max(m.name) as name,
             round(sum(units), 2) as units, round(sum(revenue), 3) as revenue,
             round(sum(revenue) filter (where not uncosted), 3) as costed_revenue,
             round(sum(cost) filter (where not uncosted), 3) as cost,
             round(sum(units) filter (where uncosted), 2) as uncosted_units,
             round(sum(revenue) filter (where uncosted), 3) as uncosted_revenue
      from f join medicines m on m.id = f.medicine_id
      group by f.medicine_id
      order by sum(revenue) desc`);
    return rows.map((r) => {
      const costedRevenue = n(r.costed_revenue);
      const margin = Math.round((costedRevenue - n(r.cost)) * 1000) / 1000;
      return {
        medicineId: r.medicine_id as string,
        name: r.name as string,
        units: n(r.units),
        revenue: n(r.revenue), // ex tax, net of returns
        costedRevenue,
        cost: n(r.cost),
        margin, // on costed lines only
        marginPercent: costedRevenue ? Math.round((margin / costedRevenue) * 1000) / 10 : null,
        uncostedUnits: n(r.uncosted_units),
        uncostedRevenue: n(r.uncosted_revenue),
      };
    });
  }

  /**
   * Stock at the end of `date`, per medicine: today's quantity minus every movement made after that
   * day (works even for batches loaded without a receive movement). Value at batch unit cost.
   * "Unusable" = expired before that day or recalled by then.
   */
  async stockValue(p: string, date: string) {
    const rows = await this.rows(sql`
      with b as (
        select b.*, m.name,
               b.quantity - coalesce((
                 select sum(mv.quantity) from stock_movements mv
                 where mv.batch_id = b.id and mv.created_at >= pharmacy_day_start(${p}, ${date}::date + 1)
               ), 0) as q,
               b.expiry_date < ${date}::date
                 or (b.recalled_at is not null and b.recalled_at < pharmacy_day_start(${p}, ${date}::date + 1)) as unusable
        from batches b join medicines m on m.id = b.medicine_id
        where m.pharmacy_id = ${p})
      select medicine_id, max(name) as name,
             round(sum(q), 2) as units, round(sum(q * unit_cost), 2) as value,
             round(coalesce(sum(q) filter (where unusable), 0), 2) as unusable_units,
             round(coalesce(sum(q * unit_cost) filter (where unusable), 0), 2) as unusable_value,
             round(coalesce(sum(q) filter (where unit_cost is null), 0), 2) as uncosted_units
      from b where q > 0
      group by medicine_id
      order by sum(q * unit_cost) desc nulls last`);
    return rows.map((r) => ({
      medicineId: r.medicine_id as string,
      name: r.name as string,
      units: n(r.units),
      value: n(r.value),
      unusableUnits: n(r.unusable_units),
      unusableValue: n(r.unusable_value),
      uncostedUnits: n(r.uncosted_units),
    }));
  }

  /**
   * Write-offs, expiries and count differences by reason (or medicine), at batch unit cost, plus
   * customer returns that couldn't go back on the shelf. Count/adjust gains are reported apart.
   */
  async losses(p: string, { from, to }: Range, by: LossGroup) {
    const key = by === 'category' ? sql`f.reason` : sql`f.medicine_id::text`;
    const rows = await this.rows(sql`
      with f as (
        select coalesce(mv.category::text, case when mv.type = 'expire' then 'expired' else 'uncategorized' end) as reason,
               b.medicine_id, mv.quantity as qty, b.unit_cost
        from stock_movements mv join batches b on b.id = mv.batch_id join medicines m on m.id = b.medicine_id
        where m.pharmacy_id = ${p} and mv.type in ('adjust', 'expire') and ${inRange(sql`mv.created_at`, p, from, to)}
        union all
        select 'unsellable_return', i.medicine_id, -ri.quantity, b.unit_cost
        from sale_return_items ri
        join sale_returns r on r.id = ri.return_id
        join sale_items i on i.id = ri.sale_item_id
        join sales s on s.id = r.sale_id
        left join batches b on b.id = i.batch_id
        where s.pharmacy_id = ${p} and not ri.restock and ${inRange(sql`r.created_at`, p, from, to)})
      select ${key} as key, ${by === 'medicine' ? sql`max(m.name)` : sql`null`} as label,
             round(coalesce(sum(-qty) filter (where qty < 0), 0), 2) as lost_units,
             round(coalesce(sum(-qty * unit_cost) filter (where qty < 0), 0), 2) as lost_value,
             round(coalesce(sum(qty) filter (where qty > 0), 0), 2) as gained_units,
             round(coalesce(sum(qty * unit_cost) filter (where qty > 0), 0), 2) as gained_value,
             round(coalesce(sum(abs(qty)) filter (where unit_cost is null), 0), 2) as uncosted_units
      from f left join medicines m on m.id = f.medicine_id
      group by 1
      order by lost_value desc, lost_units desc`);
    return rows.map((r) => ({
      key: String(r.key),
      label: (r.label as string | null) ?? String(r.key),
      lostUnits: n(r.lost_units),
      lostValue: n(r.lost_value),
      gainedUnits: n(r.gained_units),
      gainedValue: n(r.gained_value),
      uncostedUnits: n(r.uncosted_units),
    }));
  }

  /** Medicines with usable stock and no sale in the last `days` days (or never), by value tied up. */
  async slowMovers(p: string, days: number) {
    const rows = await this.rows(sql`
      with st as (
        select m.id, m.name,
               sum(b.quantity) as units, sum(b.quantity * b.unit_cost) as value,
               coalesce(sum(b.quantity) filter (where b.unit_cost is null), 0) as uncosted_units
        from medicines m join batches b on b.medicine_id = m.id
        where m.pharmacy_id = ${p} and m.deleted_at is null and b.quantity > 0
          and b.expiry_date >= pharmacy_today(${p}) and b.recalled_at is null
        group by m.id),
      last as (
        select i.medicine_id, max(s.sold_at) as at
        from sale_items i join sales s on s.id = i.sale_id
        where s.pharmacy_id = ${p} and s.voided_at is null
        group by 1)
      select st.*, to_char(last.at at time zone ${tz(p)}, 'YYYY-MM-DD') as last_sold,
             pharmacy_today(${p}) - (last.at at time zone ${tz(p)})::date as days_since
      from st left join last on last.medicine_id = st.id
      where last.at is null or last.at < pharmacy_day_start(${p}, pharmacy_today(${p}) - ${days}::int + 1)
      order by st.value desc nulls last, st.units desc`);
    return rows.map((r) => ({
      medicineId: r.id as string,
      name: r.name as string,
      units: n(r.units),
      value: n(r.value),
      uncostedUnits: n(r.uncosted_units),
      lastSold: (r.last_sold as string | null) ?? null,
      daysSince: nOrNull(r.days_since),
    }));
  }

  /** Orders received in the period, per supplier: spend at the order's unit cost, delivery time sent → received. */
  async purchases(p: string, { from, to }: Range) {
    const rows = await this.rows(sql`
      with o as (
        select po.id, po.supplier_id,
               extract(epoch from po.received_at - po.sent_at) / 86400 as delivery_days,
               (select sum(coalesce(it.received_quantity, 0)) from purchase_order_items it where it.purchase_order_id = po.id) as units,
               (select sum(it.received_quantity * it.unit_cost) from purchase_order_items it where it.purchase_order_id = po.id) as spend,
               (select count(*) from purchase_order_items it where it.purchase_order_id = po.id and it.unit_cost is null) as uncosted_lines
        from purchase_orders po
        where po.pharmacy_id = ${p} and po.status = 'received' and ${inRange(sql`po.received_at`, p, from, to)})
      select coalesce(o.supplier_id::text, 'none') as key, coalesce(max(sup.name), 'No supplier') as label,
             count(*) as orders, round(sum(units), 2) as units, round(coalesce(sum(spend), 0), 2) as spend,
             sum(uncosted_lines) as uncosted_lines, round(avg(delivery_days), 1) as avg_delivery_days
      from o left join suppliers sup on sup.id = o.supplier_id
      group by 1 order by spend desc`);
    return rows.map((r) => ({
      key: String(r.key),
      label: String(r.label),
      orders: n(r.orders),
      units: n(r.units),
      spend: n(r.spend),
      uncostedLines: n(r.uncosted_lines),
      avgDeliveryDays: nOrNull(r.avg_delivery_days),
    }));
  }

  /** Per person (current members, plus anyone with activity): sales, discounts given, returns, voids, stock changes. */
  async users(p: string, { from, to }: Range) {
    const rows = await this.rows(sql`
      with f as (
        select s.user_id, 1 as sales, (select sum(${paid}) from sale_items i where i.sale_id = s.id) as revenue,
               coalesce(s.discount, 0) as discounts, 0 as returns, 0::numeric as refunds, 0 as voids, 0 as adjustments, 0::numeric as adjusted_units
        from sales s
        where s.pharmacy_id = ${p} and s.source = 'app' and s.voided_at is null and ${inRange(sql`s.sold_at`, p, from, to)}
        union all
        select r.user_id, 0, 0, 0, 1, r.refund_amount, 0, 0, 0
        from sale_returns r join sales s on s.id = r.sale_id
        where s.pharmacy_id = ${p} and ${inRange(sql`r.created_at`, p, from, to)}
        union all
        select a.user_id, 0, 0, 0, 0, 0, 1, 0, 0
        from audit_log a
        where a.pharmacy_id = ${p} and a.action = 'sale.void' and ${inRange(sql`a.created_at`, p, from, to)}
        union all
        select mv.user_id, 0, 0, 0, 0, 0, 0, 1, mv.quantity
        from stock_movements mv join batches b on b.id = mv.batch_id join medicines m on m.id = b.medicine_id
        where m.pharmacy_id = ${p} and mv.type in ('adjust', 'expire') and ${inRange(sql`mv.created_at`, p, from, to)}
        union all
        select pm.user_id, 0, 0, 0, 0, 0, 0, 0, 0 from pharmacy_members pm where pm.pharmacy_id = ${p})
      select f.user_id, max(u.full_name) as name, max(pm.role::text) as role,
             sum(sales) as sales, round(coalesce(sum(revenue), 0), 3) as revenue, round(sum(discounts), 3) as discounts,
             sum(returns) as returns, round(sum(refunds), 3) as refunds, sum(voids) as voids,
             sum(adjustments) as adjustments, round(sum(adjusted_units), 2) as adjusted_units
      from f
      left join users u on u.id = f.user_id
      left join pharmacy_members pm on pm.user_id = f.user_id and pm.pharmacy_id = ${p}
      where f.user_id is not null
      group by f.user_id
      order by revenue desc, name`);
    return rows.map((r) => ({
      userId: r.user_id as string,
      name: (r.name as string | null) ?? 'Deleted user',
      role: (r.role as string | null) ?? null, // null = no longer a member
      sales: n(r.sales),
      revenue: n(r.revenue),
      discounts: n(r.discounts),
      returns: n(r.returns),
      refunds: n(r.refunds),
      voids: n(r.voids),
      adjustments: n(r.adjustments),
      adjustedUnits: n(r.adjusted_units),
    }));
  }
}
