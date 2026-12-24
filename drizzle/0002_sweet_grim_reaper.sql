CREATE TYPE "public"."variant_selection_type" AS ENUM('SINGLE', 'MULTIPLE');--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD COLUMN "selection_type" "variant_selection_type" DEFAULT 'SINGLE' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "idempotency_key" varchar(120);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_orders_restaurant_idempotency" ON "orders" USING btree ("restaurant_id","idempotency_key") WHERE "orders"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_tx_restaurant_webhook_tx" ON "payment_transactions" USING btree ("restaurant_id","provider_transaction_id") WHERE "payment_transactions"."provider_transaction_id" IS NOT NULL AND "payment_transactions"."transaction_type" = 'WEBHOOK';