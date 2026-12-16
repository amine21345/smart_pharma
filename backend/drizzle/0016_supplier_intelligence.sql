CREATE TABLE "supplier_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"medicine_id" uuid NOT NULL,
	"unit_price" numeric(12, 3) NOT NULL,
	"lead_time_days" integer NOT NULL,
	"min_order_quantity" integer DEFAULT 1 NOT NULL,
	"pack_size" integer DEFAULT 1 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_products_supplierId_medicineId_unique" UNIQUE("supplier_id","medicine_id"),
	CONSTRAINT "supplier_products_unit_price_non_negative" CHECK ("supplier_products"."unit_price" >= 0),
	CONSTRAINT "supplier_products_lead_time_days_range" CHECK ("supplier_products"."lead_time_days" between 1 and 90),
	CONSTRAINT "supplier_products_moq_positive" CHECK ("supplier_products"."min_order_quantity" >= 1),
	CONSTRAINT "supplier_products_pack_size_positive" CHECK ("supplier_products"."pack_size" >= 1)
);
--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "shelf_life_days" integer DEFAULT 730 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "expected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_products_medicine_id_index" ON "supplier_products" USING btree ("medicine_id");--> statement-breakpoint
ALTER TABLE "medicines" ADD CONSTRAINT "medicines_shelf_life_days_range" CHECK ("medicines"."shelf_life_days" between 1 and 3650);