CREATE TABLE "cash_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"user_id" uuid,
	"opening_float" numeric(12, 3) NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"expected_cash" numeric(12, 3),
	"counted_cash" numeric(12, 3),
	"note" text,
	CONSTRAINT "cash_sessions_opening_float_non_negative" CHECK ("cash_sessions"."opening_float" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount" numeric(12, 3) NOT NULL,
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "sale_return_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_id" uuid NOT NULL,
	"sale_item_id" uuid NOT NULL,
	"quantity" numeric(10, 2) NOT NULL,
	"restock" boolean NOT NULL,
	"amount" numeric(12, 3) NOT NULL,
	CONSTRAINT "sale_return_items_quantity_positive" CHECK ("sale_return_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "sale_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_id" uuid NOT NULL,
	"user_id" uuid,
	"cash_session_id" uuid,
	"reason" text NOT NULL,
	"refund_method" text NOT NULL,
	"refund_amount" numeric(12, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "payment_methods" text[] DEFAULT '{cash,card,other}' NOT NULL;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "max_staff_discount_percent" numeric(5, 2) DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "last_receipt_number" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "gross" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "discount" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "discount" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "receipt_number" integer;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "prescription_ref" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "cash_session_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_return_id_sale_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."sale_returns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_sale_item_id_sale_items_id_fk" FOREIGN KEY ("sale_item_id") REFERENCES "public"."sale_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_cash_session_id_cash_sessions_id_fk" FOREIGN KEY ("cash_session_id") REFERENCES "public"."cash_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_sessions_one_open_per_user" ON "cash_sessions" USING btree ("pharmacy_id","user_id") WHERE "cash_sessions"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "cash_sessions_pharmacy_id_opened_at_index" ON "cash_sessions" USING btree ("pharmacy_id","opened_at");--> statement-breakpoint
CREATE INDEX "payments_sale_id_index" ON "payments" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_return_items_return_id_index" ON "sale_return_items" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "sale_return_items_sale_item_id_index" ON "sale_return_items" USING btree ("sale_item_id");--> statement-breakpoint
CREATE INDEX "sale_returns_sale_id_index" ON "sale_returns" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_returns_cash_session_id_index" ON "sale_returns" USING btree ("cash_session_id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_cash_session_id_cash_sessions_id_fk" FOREIGN KEY ("cash_session_id") REFERENCES "public"."cash_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_cash_session_id_index" ON "sales" USING btree ("cash_session_id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_pharmacyId_receiptNumber_unique" UNIQUE("pharmacy_id","receipt_number");--> statement-breakpoint
ALTER TABLE "pharmacies" ADD CONSTRAINT "pharmacies_max_staff_discount_range" CHECK ("pharmacies"."max_staff_discount_percent" between 0 and 100);--> statement-breakpoint
-- Past app sales get receipt numbers in sale order; the counter continues from there.
UPDATE sales s SET receipt_number = n.rn
FROM (SELECT id, row_number() OVER (PARTITION BY pharmacy_id ORDER BY sold_at, created_at) AS rn FROM sales WHERE source = 'app') n
WHERE n.id = s.id;--> statement-breakpoint
UPDATE pharmacies p SET last_receipt_number = coalesce((SELECT max(receipt_number) FROM sales WHERE pharmacy_id = p.id), 0);--> statement-breakpoint
UPDATE sale_items SET gross = round(quantity * unit_price, 3), discount = 0 WHERE unit_price IS NOT NULL;
