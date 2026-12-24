import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { timestamps, uuidPrimaryKey } from "../../db/schema/columns";
import { orderActorTypeEnum, orderStatusEnum } from "../../db/schema/enums";
import { menuItems, menuItemVariants } from "../menu/menu.schema";
import { restaurants } from "../restaurants/restaurants.schema";
import { users } from "../users/users.schema";

export interface OrderItemCustomizationSnapshot {
  groupName: string;
  optionName: string;
  priceDeltaPaise: number;
}

export const dailyTokenCounters = pgTable(
  "daily_token_counters",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    lastTokenNumber: integer("last_token_number").default(0).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_daily_token_counters_restaurant_date").on(
      table.restaurantId,
      table.businessDate
    ),
    check(
      "chk_daily_token_counters_non_negative",
      sql`${table.lastTokenNumber} >= 0`
    ),
  ]
);

export const orders = pgTable(
  "orders",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    orderNumber: varchar("order_number", { length: 32 }).notNull(),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    tokenNumber: integer("token_number"),
    tokenDisplay: varchar("token_display", { length: 20 }),
    status: orderStatusEnum("status").default("PAYMENT_PENDING").notNull(),
    customerName: varchar("customer_name", { length: 120 }),
    customerPhone: varchar("customer_phone", { length: 20 }),
    customerNotes: text("customer_notes"),
    customerAccessTokenHash: varchar("customer_access_token_hash", {
      length: 128,
    }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 120 }),
    subtotalPaise: integer("subtotal_paise").notNull(),
    taxPaise: integer("tax_paise").default(0).notNull(),
    packagingFeePaise: integer("packaging_fee_paise").default(0).notNull(),
    discountPaise: integer("discount_paise").default(0).notNull(),
    totalPaise: integer("total_paise").notNull(),
    currency: varchar("currency", { length: 3 }).default("INR").notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    preparingAt: timestamp("preparing_at", { withTimezone: true }),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_orders_restaurant_order_number").on(
      table.restaurantId,
      table.orderNumber
    ),
    uniqueIndex("uq_orders_restaurant_date_token")
      .on(table.restaurantId, table.businessDate, table.tokenNumber)
      .where(sql`${table.tokenNumber} IS NOT NULL`),
    uniqueIndex("uq_orders_restaurant_idempotency")
      .on(table.restaurantId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index("idx_orders_restaurant_status_created").on(
      table.restaurantId,
      table.status,
      table.createdAt
    ),
    index("idx_orders_restaurant_date_status").on(
      table.restaurantId,
      table.businessDate,
      table.status
    ),
    index("idx_orders_customer_access_token_hash").on(
      table.customerAccessTokenHash
    ),
    check("chk_orders_subtotal_paise", sql`${table.subtotalPaise} >= 0`),
    check("chk_orders_tax_paise", sql`${table.taxPaise} >= 0`),
    check(
      "chk_orders_packaging_fee_paise",
      sql`${table.packagingFeePaise} >= 0`
    ),
    check("chk_orders_discount_paise", sql`${table.discountPaise} >= 0`),
    check("chk_orders_total_paise", sql`${table.totalPaise} >= 0`),
    check(
      "chk_orders_token_positive",
      sql`${table.tokenNumber} IS NULL OR ${table.tokenNumber} > 0`
    ),
  ]
);

export const orderItems = pgTable(
  "order_items",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    menuItemId: uuid("menu_item_id").references(() => menuItems.id, {
      onDelete: "set null",
    }),
    menuItemVariantId: uuid("menu_item_variant_id").references(
      () => menuItemVariants.id,
      { onDelete: "set null" }
    ),
    itemNameSnapshot: varchar("item_name_snapshot", { length: 160 }).notNull(),
    variantNameSnapshot: varchar("variant_name_snapshot", { length: 100 }),
    customizationsSnapshot: jsonb("customizations_snapshot")
      .$type<OrderItemCustomizationSnapshot[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
    quantity: integer("quantity").notNull(),
    lineTotalPaise: integer("line_total_paise").notNull(),
    specialInstructions: text("special_instructions"),
    ...timestamps,
  },
  (table) => [
    index("idx_order_items_order_id").on(table.orderId),
    index("idx_order_items_restaurant_id").on(table.restaurantId),
    check("chk_order_items_unit_price", sql`${table.unitPricePaise} >= 0`),
    check("chk_order_items_quantity", sql`${table.quantity} > 0`),
    check("chk_order_items_line_total", sql`${table.lineTotalPaise} >= 0`),
  ]
);

export const orderStatusHistory = pgTable(
  "order_status_history",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    fromStatus: orderStatusEnum("from_status"),
    toStatus: orderStatusEnum("to_status").notNull(),
    actorType: orderActorTypeEnum("actor_type").default("SYSTEM").notNull(),
    changedByUserId: uuid("changed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reason: text("reason"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_order_status_history_order_created").on(
      table.orderId,
      table.createdAt
    ),
    index("idx_order_status_history_restaurant_id").on(table.restaurantId),
  ]
);
