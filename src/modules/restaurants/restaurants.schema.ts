import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  time,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { softDelete, timestamps, uuidPrimaryKey } from "../../db/schema/columns";

export const restaurants = pgTable(
  "restaurants",
  {
    ...uuidPrimaryKey,
    name: varchar("name", { length: 160 }).notNull(),
    slug: varchar("slug", { length: 120 }).notNull(),
    qrCodeToken: varchar("qr_code_token", { length: 64 }).notNull(),
    description: text("description"),
    phone: varchar("phone", { length: 20 }),
    email: varchar("email", { length: 255 }),
    addressLine1: varchar("address_line_1", { length: 255 }),
    addressLine2: varchar("address_line_2", { length: 255 }),
    city: varchar("city", { length: 100 }),
    state: varchar("state", { length: 100 }),
    postalCode: varchar("postal_code", { length: 20 }),
    countryCode: varchar("country_code", { length: 2 }).default("IN").notNull(),
    timezone: varchar("timezone", { length: 64 })
      .default("Asia/Kolkata")
      .notNull(),
    currency: varchar("currency", { length: 3 }).default("INR").notNull(),
    gstNumber: varchar("gst_number", { length: 20 }),
    fssaiLicenseNumber: varchar("fssai_license_number", { length: 20 }),
    logoUrl: text("logo_url"),
    isActive: boolean("is_active").default(true).notNull(),
    ...timestamps,
    ...softDelete,
  },
  (table) => [
    uniqueIndex("uq_restaurants_slug").on(table.slug),
    uniqueIndex("uq_restaurants_qr_code_token").on(table.qrCodeToken),
    index("idx_restaurants_is_active").on(table.isActive),
  ]
);

export const restaurantSettings = pgTable(
  "restaurant_settings",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    isAcceptingOrders: boolean("is_accepting_orders").default(true).notNull(),
    pauseReason: varchar("pause_reason", { length: 255 }),
    autoConfirmPaidOrders: boolean("auto_confirm_paid_orders")
      .default(true)
      .notNull(),
    allowStaticUpiQr: boolean("allow_static_upi_qr").default(false).notNull(),
    staticUpiVpa: varchar("static_upi_vpa", { length: 120 }),
    staticUpiMerchantName: varchar("static_upi_merchant_name", { length: 120 }),
    staticUpiQrImageUrl: text("static_upi_qr_image_url"),
    allowOnlineGateway: boolean("allow_online_gateway")
      .default(false)
      .notNull(),
    onlineGatewayProvider: varchar("online_gateway_provider", { length: 50 }),
    allowPayAtCounter: boolean("allow_pay_at_counter")
      .default(false)
      .notNull(),
    tokenPrefix: varchar("token_prefix", { length: 10 }).default("").notNull(),
    estimatedPrepMinutes: integer("estimated_prep_minutes")
      .default(15)
      .notNull(),
    taxPercentageBasisPoints: integer("tax_percentage_basis_points")
      .default(0)
      .notNull(),
    packagingFeePaise: integer("packaging_fee_paise").default(0).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_restaurant_settings_restaurant_id").on(table.restaurantId),
    check(
      "chk_restaurant_settings_prep_minutes",
      sql`${table.estimatedPrepMinutes} >= 0`
    ),
    check(
      "chk_restaurant_settings_tax_bps",
      sql`${table.taxPercentageBasisPoints} >= 0 AND ${table.taxPercentageBasisPoints} <= 10000`
    ),
    check(
      "chk_restaurant_settings_packaging_fee",
      sql`${table.packagingFeePaise} >= 0`
    ),
  ]
);

export const restaurantOperatingHours = pgTable(
  "restaurant_operating_hours",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    /** 0 = Sunday, 1 = Monday, ..., 6 = Saturday */
    dayOfWeek: smallint("day_of_week").notNull(),
    isClosed: boolean("is_closed").default(false).notNull(),
    openTime: time("open_time").default("09:00:00").notNull(),
    closeTime: time("close_time").default("22:00:00").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_operating_hours_restaurant_day").on(
      table.restaurantId,
      table.dayOfWeek
    ),
    index("idx_operating_hours_restaurant_id").on(table.restaurantId),
    check(
      "chk_operating_hours_day_of_week",
      sql`${table.dayOfWeek} >= 0 AND ${table.dayOfWeek} <= 6`
    ),
  ]
);
