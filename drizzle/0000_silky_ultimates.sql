CREATE TYPE "public"."food_type" AS ENUM('VEG', 'NON_VEG', 'EGG', 'VEGAN');--> statement-breakpoint
CREATE TYPE "public"."order_actor_type" AS ENUM('SYSTEM', 'CUSTOMER', 'STAFF', 'PAYMENT_WEBHOOK');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('PAYMENT_PENDING', 'PAYMENT_FAILED', 'CONFIRMED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('STATIC_UPI_QR', 'ONLINE_GATEWAY', 'PAY_AT_COUNTER');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('PENDING', 'AWAITING_VERIFICATION', 'VERIFIED', 'FAILED', 'REFUND_PENDING', 'REFUNDED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."payment_transaction_status" AS ENUM('PENDING', 'SUCCEEDED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."payment_transaction_type" AS ENUM('INITIATION', 'WEBHOOK', 'MANUAL_VERIFICATION', 'CAPTURE', 'REFUND');--> statement-breakpoint
CREATE TYPE "public"."staff_status" AS ENUM('ACTIVE', 'INVITED', 'SUSPENDED');--> statement-breakpoint
CREATE TABLE "restaurant_operating_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"day_of_week" smallint NOT NULL,
	"is_closed" boolean DEFAULT false NOT NULL,
	"open_time" time DEFAULT '09:00:00' NOT NULL,
	"close_time" time DEFAULT '22:00:00' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_operating_hours_day_of_week" CHECK ("restaurant_operating_hours"."day_of_week" >= 0 AND "restaurant_operating_hours"."day_of_week" <= 6)
);
--> statement-breakpoint
CREATE TABLE "restaurant_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"is_accepting_orders" boolean DEFAULT true NOT NULL,
	"pause_reason" varchar(255),
	"auto_confirm_paid_orders" boolean DEFAULT true NOT NULL,
	"allow_static_upi_qr" boolean DEFAULT false NOT NULL,
	"static_upi_vpa" varchar(120),
	"static_upi_merchant_name" varchar(120),
	"static_upi_qr_image_url" text,
	"allow_online_gateway" boolean DEFAULT false NOT NULL,
	"online_gateway_provider" varchar(50),
	"allow_pay_at_counter" boolean DEFAULT false NOT NULL,
	"token_prefix" varchar(10) DEFAULT '' NOT NULL,
	"estimated_prep_minutes" integer DEFAULT 15 NOT NULL,
	"tax_percentage_basis_points" integer DEFAULT 0 NOT NULL,
	"packaging_fee_paise" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_restaurant_settings_prep_minutes" CHECK ("restaurant_settings"."estimated_prep_minutes" >= 0),
	CONSTRAINT "chk_restaurant_settings_tax_bps" CHECK ("restaurant_settings"."tax_percentage_basis_points" >= 0 AND "restaurant_settings"."tax_percentage_basis_points" <= 10000),
	CONSTRAINT "chk_restaurant_settings_packaging_fee" CHECK ("restaurant_settings"."packaging_fee_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(160) NOT NULL,
	"slug" varchar(120) NOT NULL,
	"qr_code_token" varchar(64) NOT NULL,
	"description" text,
	"phone" varchar(20),
	"email" varchar(255),
	"address_line_1" varchar(255),
	"address_line_2" varchar(255),
	"city" varchar(100),
	"state" varchar(100),
	"postal_code" varchar(20),
	"country_code" varchar(2) DEFAULT 'IN' NOT NULL,
	"timezone" varchar(64) DEFAULT 'Asia/Kolkata' NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"gst_number" varchar(20),
	"fssai_license_number" varchar(20),
	"logo_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"phone" varchar(20),
	"full_name" varchar(120) NOT NULL,
	"password_hash" text NOT NULL,
	"is_email_verified" boolean DEFAULT false NOT NULL,
	"is_platform_admin" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(100) NOT NULL,
	"module" varchar(50) NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" uuid NOT NULL,
	"permission_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_id_pk" PRIMARY KEY("role_id","permission_id")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid,
	"code" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "restaurant_staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"status" "staff_status" DEFAULT 'ACTIVE' NOT NULL,
	"invited_by_user_id" uuid,
	"joined_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "menu_item_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"group_name" varchar(80) DEFAULT 'Option' NOT NULL,
	"name" varchar(100) NOT NULL,
	"price_delta_paise" integer DEFAULT 0 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "menu_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" varchar(160) NOT NULL,
	"description" text,
	"image_url" text,
	"food_type" "food_type" DEFAULT 'VEG' NOT NULL,
	"base_price_paise" integer NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	"is_featured" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"prep_time_minutes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "chk_menu_items_base_price_paise" CHECK ("menu_items"."base_price_paise" >= 0),
	CONSTRAINT "chk_menu_items_prep_time_minutes" CHECK ("menu_items"."prep_time_minutes" IS NULL OR "menu_items"."prep_time_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "daily_token_counters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"last_token_number" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_daily_token_counters_non_negative" CHECK ("daily_token_counters"."last_token_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"menu_item_id" uuid,
	"menu_item_variant_id" uuid,
	"item_name_snapshot" varchar(160) NOT NULL,
	"variant_name_snapshot" varchar(100),
	"customizations_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"unit_price_paise" integer NOT NULL,
	"quantity" integer NOT NULL,
	"line_total_paise" integer NOT NULL,
	"special_instructions" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_order_items_unit_price" CHECK ("order_items"."unit_price_paise" >= 0),
	CONSTRAINT "chk_order_items_quantity" CHECK ("order_items"."quantity" > 0),
	CONSTRAINT "chk_order_items_line_total" CHECK ("order_items"."line_total_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"from_status" "order_status",
	"to_status" "order_status" NOT NULL,
	"actor_type" "order_actor_type" DEFAULT 'SYSTEM' NOT NULL,
	"changed_by_user_id" uuid,
	"reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"order_number" varchar(32) NOT NULL,
	"business_date" date NOT NULL,
	"token_number" integer,
	"token_display" varchar(20),
	"status" "order_status" DEFAULT 'PAYMENT_PENDING' NOT NULL,
	"customer_name" varchar(120),
	"customer_phone" varchar(20),
	"customer_notes" text,
	"customer_access_token_hash" varchar(128) NOT NULL,
	"subtotal_paise" integer NOT NULL,
	"tax_paise" integer DEFAULT 0 NOT NULL,
	"packaging_fee_paise" integer DEFAULT 0 NOT NULL,
	"discount_paise" integer DEFAULT 0 NOT NULL,
	"total_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"confirmed_at" timestamp with time zone,
	"preparing_at" timestamp with time zone,
	"ready_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancellation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_orders_subtotal_paise" CHECK ("orders"."subtotal_paise" >= 0),
	CONSTRAINT "chk_orders_tax_paise" CHECK ("orders"."tax_paise" >= 0),
	CONSTRAINT "chk_orders_packaging_fee_paise" CHECK ("orders"."packaging_fee_paise" >= 0),
	CONSTRAINT "chk_orders_discount_paise" CHECK ("orders"."discount_paise" >= 0),
	CONSTRAINT "chk_orders_total_paise" CHECK ("orders"."total_paise" >= 0),
	CONSTRAINT "chk_orders_token_positive" CHECK ("orders"."token_number" IS NULL OR "orders"."token_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "payment_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"transaction_type" "payment_transaction_type" NOT NULL,
	"status" "payment_transaction_status" NOT NULL,
	"amount_paise" integer NOT NULL,
	"provider_transaction_id" varchar(160),
	"idempotency_key" varchar(160),
	"raw_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"performed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_payment_transactions_amount_non_negative" CHECK ("payment_transactions"."amount_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"payment_method" "payment_method" NOT NULL,
	"provider" varchar(50) NOT NULL,
	"status" "payment_status" DEFAULT 'PENDING' NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"provider_order_id" varchar(160),
	"provider_payment_id" varchar(160),
	"upi_reference_number" varchar(100),
	"verified_by_user_id" uuid,
	"verified_at" timestamp with time zone,
	"failure_reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_payments_amount_paise_positive" CHECK ("payments"."amount_paise" > 0)
);
--> statement-breakpoint
ALTER TABLE "restaurant_operating_hours" ADD CONSTRAINT "restaurant_operating_hours_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurant_settings" ADD CONSTRAINT "restaurant_settings_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurant_staff" ADD CONSTRAINT "restaurant_staff_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurant_staff" ADD CONSTRAINT "restaurant_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurant_staff" ADD CONSTRAINT "restaurant_staff_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurant_staff" ADD CONSTRAINT "restaurant_staff_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_item_variants" ADD CONSTRAINT "menu_item_variants_menu_item_id_menu_items_id_fk" FOREIGN KEY ("menu_item_id") REFERENCES "public"."menu_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_token_counters" ADD CONSTRAINT "daily_token_counters_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_menu_item_id_menu_items_id_fk" FOREIGN KEY ("menu_item_id") REFERENCES "public"."menu_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_menu_item_variant_id_menu_item_variants_id_fk" FOREIGN KEY ("menu_item_variant_id") REFERENCES "public"."menu_item_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_performed_by_user_id_users_id_fk" FOREIGN KEY ("performed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_operating_hours_restaurant_day" ON "restaurant_operating_hours" USING btree ("restaurant_id","day_of_week");--> statement-breakpoint
CREATE INDEX "idx_operating_hours_restaurant_id" ON "restaurant_operating_hours" USING btree ("restaurant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_restaurant_settings_restaurant_id" ON "restaurant_settings" USING btree ("restaurant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_restaurants_slug" ON "restaurants" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_restaurants_qr_code_token" ON "restaurants" USING btree ("qr_code_token");--> statement-breakpoint
CREATE INDEX "idx_restaurants_is_active" ON "restaurants" USING btree ("is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_users_email" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "idx_users_phone" ON "users" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "idx_users_is_active" ON "users" USING btree ("is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_permissions_code" ON "permissions" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_permissions_module" ON "permissions" USING btree ("module");--> statement-breakpoint
CREATE INDEX "idx_role_permissions_permission_id" ON "role_permissions" USING btree ("permission_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_roles_tenant_code" ON "roles" USING btree ("restaurant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_roles_system_code" ON "roles" USING btree ("code") WHERE "roles"."restaurant_id" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_roles_restaurant_id" ON "roles" USING btree ("restaurant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_restaurant_staff_restaurant_user" ON "restaurant_staff" USING btree ("restaurant_id","user_id");--> statement-breakpoint
CREATE INDEX "idx_restaurant_staff_restaurant_status" ON "restaurant_staff" USING btree ("restaurant_id","status");--> statement-breakpoint
CREATE INDEX "idx_restaurant_staff_user_id" ON "restaurant_staff" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_restaurant_staff_role_id" ON "restaurant_staff" USING btree ("role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_categories_restaurant_name_active" ON "categories" USING btree ("restaurant_id","name") WHERE "categories"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_categories_restaurant_sort" ON "categories" USING btree ("restaurant_id","sort_order");--> statement-breakpoint
CREATE INDEX "idx_menu_item_variants_restaurant_id" ON "menu_item_variants" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "idx_menu_item_variants_item_sort" ON "menu_item_variants" USING btree ("menu_item_id","sort_order");--> statement-breakpoint
CREATE INDEX "idx_menu_items_restaurant_id" ON "menu_items" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "idx_menu_items_category_id" ON "menu_items" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "idx_menu_items_restaurant_available" ON "menu_items" USING btree ("restaurant_id","is_available");--> statement-breakpoint
CREATE INDEX "idx_menu_items_restaurant_cat_sort" ON "menu_items" USING btree ("restaurant_id","category_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_daily_token_counters_restaurant_date" ON "daily_token_counters" USING btree ("restaurant_id","business_date");--> statement-breakpoint
CREATE INDEX "idx_order_items_order_id" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "idx_order_items_restaurant_id" ON "order_items" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "idx_order_status_history_order_created" ON "order_status_history" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_order_status_history_restaurant_id" ON "order_status_history" USING btree ("restaurant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_orders_restaurant_order_number" ON "orders" USING btree ("restaurant_id","order_number");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_orders_restaurant_date_token" ON "orders" USING btree ("restaurant_id","business_date","token_number") WHERE "orders"."token_number" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_orders_restaurant_status_created" ON "orders" USING btree ("restaurant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "idx_orders_restaurant_date_status" ON "orders" USING btree ("restaurant_id","business_date","status");--> statement-breakpoint
CREATE INDEX "idx_orders_customer_access_token_hash" ON "orders" USING btree ("customer_access_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_transactions_restaurant_idempotency" ON "payment_transactions" USING btree ("restaurant_id","idempotency_key") WHERE "payment_transactions"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_payment_transactions_payment_id" ON "payment_transactions" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "idx_payment_transactions_restaurant_id" ON "payment_transactions" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "idx_payment_transactions_provider_tx_id" ON "payment_transactions" USING btree ("provider_transaction_id");--> statement-breakpoint
CREATE INDEX "idx_payments_restaurant_status" ON "payments" USING btree ("restaurant_id","status");--> statement-breakpoint
CREATE INDEX "idx_payments_order_id" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "idx_payments_provider_order_id" ON "payments" USING btree ("provider_order_id");--> statement-breakpoint
CREATE INDEX "idx_payments_provider_payment_id" ON "payments" USING btree ("provider_payment_id");