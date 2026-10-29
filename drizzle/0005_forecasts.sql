CREATE TYPE "public"."forecast_method" AS ENUM('model', 'baseline');--> statement-breakpoint
CREATE TABLE "forecasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"medicine_id" uuid NOT NULL,
	"horizon_days" integer NOT NULL,
	"predicted_units" numeric(10, 2) NOT NULL,
	"method" "forecast_method" NOT NULL,
	"model_version" text,
	"history_end_date" date NOT NULL,
	"generated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "forecasts" ADD CONSTRAINT "forecasts_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecasts_medicine_id_generated_at_index" ON "forecasts" USING btree ("medicine_id","generated_at");