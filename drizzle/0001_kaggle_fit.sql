CREATE TYPE "public"."sale_source" AS ENUM('app', 'import');--> statement-breakpoint
ALTER TYPE "public"."movement_type" ADD VALUE 'expire';--> statement-breakpoint
ALTER TABLE "batches" ALTER COLUMN "quantity" SET DATA TYPE numeric(10, 2);--> statement-breakpoint
ALTER TABLE "sale_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(10, 2);--> statement-breakpoint
ALTER TABLE "stock_movements" ALTER COLUMN "quantity" SET DATA TYPE numeric(10, 2);--> statement-breakpoint
ALTER TABLE "medicines" ADD COLUMN "atc_code" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "source" "sale_source" DEFAULT 'app' NOT NULL;