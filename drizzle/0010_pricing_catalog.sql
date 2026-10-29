CREATE TYPE "public"."sell_by" AS ENUM('unit', 'pack');--> statement-breakpoint
CREATE TABLE "price_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"medicine_id" uuid NOT NULL,
	"old_price" numeric(12, 3),
	"new_price" numeric(12, 3),
	"old_tax_rate" numeric(5, 2),
	"new_tax_rate" numeric(5, 2),
	"user_id" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(12, 4);--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "selling_price" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "tax_rate" numeric(5, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "gtin" text;--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "prescription_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "pack_size" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "sell_by" "sell_by" DEFAULT 'unit' NOT NULL;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "currency" text DEFAULT 'TND' NOT NULL;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "tax_id" text;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "receipt_footer" text;--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "tax_rate" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "total" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "tax_total" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_changes_medicine_id_changed_at_index" ON "price_changes" USING btree ("medicine_id","changed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "medicines_pharmacy_gtin" ON "medicines" USING btree ("pharmacy_id","gtin") WHERE "medicines"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "medicines" ADD CONSTRAINT "medicines_selling_price_non_negative" CHECK ("medicines"."selling_price" >= 0);--> statement-breakpoint
ALTER TABLE "medicines" ADD CONSTRAINT "medicines_tax_rate_range" CHECK ("medicines"."tax_rate" between 0 and 100);--> statement-breakpoint
ALTER TABLE "medicines" ADD CONSTRAINT "medicines_pack_size_positive" CHECK ("medicines"."pack_size" >= 1);--> statement-breakpoint
ALTER TABLE "pharmacies" ADD CONSTRAINT "pharmacies_currency_iso" CHECK ("pharmacies"."currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
-- The pharmacy's own day: "today", expiry and day buckets follow pharmacies.timezone, not the DB's UTC.
CREATE FUNCTION pharmacy_today(p uuid) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE timezone)::date FROM pharmacies WHERE id = p
$$;--> statement-breakpoint
CREATE FUNCTION medicine_today(m uuid) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE p.timezone)::date FROM medicines md JOIN pharmacies p ON p.id = md.pharmacy_id WHERE md.id = m
$$;--> statement-breakpoint
-- Midnight of day d in the pharmacy's timezone, as an instant.
CREATE FUNCTION pharmacy_day_start(p uuid, d date) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT d::timestamp AT TIME ZONE timezone FROM pharmacies WHERE id = p
$$;--> statement-breakpoint
-- Medicines with priced history (e.g. the Indonesia demo) start from their latest sale price.
UPDATE medicines m SET selling_price = round(last.unit_price, 3)
FROM (
  SELECT DISTINCT ON (i.medicine_id) i.medicine_id, i.unit_price
  FROM sale_items i JOIN sales s ON s.id = i.sale_id
  WHERE i.unit_price IS NOT NULL
  ORDER BY i.medicine_id, s.sold_at DESC
) last
WHERE last.medicine_id = m.id;
