ALTER TABLE "forecasts" ADD COLUMN "low_units" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "forecasts" ADD COLUMN "high_units" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "forecasts" ADD COLUMN "drivers" jsonb;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "safety_stock_from_range" boolean DEFAULT false NOT NULL;