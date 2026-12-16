CREATE TYPE "public"."org_role" AS ENUM('org_admin', 'org_viewer');--> statement-breakpoint
CREATE TYPE "public"."transfer_status" AS ENUM('requested', 'shipped', 'received', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."movement_type" ADD VALUE 'transfer';--> statement-breakpoint
CREATE TABLE "organization_members" (
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "org_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_members_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"from_pharmacy_id" uuid NOT NULL,
	"to_pharmacy_id" uuid NOT NULL,
	"from_medicine_id" uuid NOT NULL,
	"to_medicine_id" uuid NOT NULL,
	"quantity" numeric(10, 2) NOT NULL,
	"status" "transfer_status" DEFAULT 'requested' NOT NULL,
	"note" text,
	"from_batch_id" uuid,
	"batch_number" text,
	"expiry_date" date,
	"unit_cost" numeric(10, 2),
	"to_batch_id" uuid,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"shipped_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "transfers_quantity_positive" CHECK ("transfers"."quantity" > 0),
	CONSTRAINT "transfers_two_pharmacies" CHECK ("transfers"."from_pharmacy_id" <> "transfers"."to_pharmacy_id")
);
--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "transfer_id" uuid;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_from_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("from_pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_to_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("to_pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_from_medicine_id_medicines_id_fk" FOREIGN KEY ("from_medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_to_medicine_id_medicines_id_fk" FOREIGN KEY ("to_medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_from_batch_id_batches_id_fk" FOREIGN KEY ("from_batch_id") REFERENCES "public"."batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_to_batch_id_batches_id_fk" FOREIGN KEY ("to_batch_id") REFERENCES "public"."batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "organization_members_user_id_index" ON "organization_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "transfers_from_pharmacy_id_created_at_index" ON "transfers" USING btree ("from_pharmacy_id","created_at");--> statement-breakpoint
CREATE INDEX "transfers_to_pharmacy_id_created_at_index" ON "transfers" USING btree ("to_pharmacy_id","created_at");--> statement-breakpoint
CREATE INDEX "transfers_organization_id_created_at_index" ON "transfers" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "transfers_from_medicine_id_index" ON "transfers" USING btree ("from_medicine_id");--> statement-breakpoint
CREATE INDEX "transfers_to_medicine_id_index" ON "transfers" USING btree ("to_medicine_id");--> statement-breakpoint
ALTER TABLE "pharmacies" ADD CONSTRAINT "pharmacies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_transfer_id_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."transfers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pharmacies_organization_id_index" ON "pharmacies" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_organization_id_index" ON "purchase_orders" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "stock_movements_transfer_id_index" ON "stock_movements" USING btree ("transfer_id");