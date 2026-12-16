CREATE INDEX "sale_items_sale_id_index" ON "sale_items" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_items_batch_id_index" ON "sale_items" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "stock_movements_sale_id_index" ON "stock_movements" USING btree ("sale_id");