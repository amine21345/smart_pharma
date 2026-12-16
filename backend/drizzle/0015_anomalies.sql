CREATE TYPE "public"."anomaly_status" AS ENUM('open', 'checked', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."anomaly_type" AS ENUM('sales_spike', 'sales_drop', 'outside_forecast', 'stock_loss', 'frequent_adjustments', 'stock_mismatch');--> statement-breakpoint
CREATE TABLE "anomalies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"medicine_id" uuid,
	"date" date NOT NULL,
	"type" "anomaly_type" NOT NULL,
	"score" numeric(10, 2) NOT NULL,
	"details" jsonb NOT NULL,
	"status" "anomaly_status" DEFAULT 'open' NOT NULL,
	"note" text,
	"checked_by" uuid,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "anomalies_pharmacyId_medicineId_date_type_unique" UNIQUE NULLS NOT DISTINCT("pharmacy_id","medicine_id","date","type")
);
--> statement-breakpoint
ALTER TABLE "anomalies" ADD CONSTRAINT "anomalies_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anomalies" ADD CONSTRAINT "anomalies_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "anomalies" ADD CONSTRAINT "anomalies_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "anomalies_medicine_id_date_index" ON "anomalies" USING btree ("medicine_id","date");