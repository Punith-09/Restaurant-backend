import { sql } from "drizzle-orm";
import {
  check,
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
import {
  paymentMethodEnum,
  paymentStatusEnum,
  paymentTransactionStatusEnum,
  paymentTransactionTypeEnum,
} from "../../db/schema/enums";
import { orders } from "../orders/orders.schema";
import { restaurants } from "../restaurants/restaurants.schema";
import { users } from "../users/users.schema";

export const payments = pgTable(
  "payments",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    paymentMethod: paymentMethodEnum("payment_method").notNull(),
    provider: varchar("provider", { length: 50 }).notNull(),
    status: paymentStatusEnum("status").default("PENDING").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    currency: varchar("currency", { length: 3 }).default("INR").notNull(),
    providerOrderId: varchar("provider_order_id", { length: 160 }),
    providerPaymentId: varchar("provider_payment_id", { length: 160 }),
    upiReferenceNumber: varchar("upi_reference_number", { length: 100 }),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    ...timestamps,
  },
  (table) => [
    index("idx_payments_restaurant_status").on(table.restaurantId, table.status),
    index("idx_payments_order_id").on(table.orderId),
    index("idx_payments_provider_order_id").on(table.providerOrderId),
    index("idx_payments_provider_payment_id").on(table.providerPaymentId),
    check("chk_payments_amount_paise_positive", sql`${table.amountPaise} > 0`),
  ]
);

export const paymentTransactions = pgTable(
  "payment_transactions",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    transactionType: paymentTransactionTypeEnum("transaction_type").notNull(),
    status: paymentTransactionStatusEnum("status").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    providerTransactionId: varchar("provider_transaction_id", { length: 160 }),
    idempotencyKey: varchar("idempotency_key", { length: 160 }),
    rawPayload: jsonb("raw_payload")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    performedByUserId: uuid("performed_by_user_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_payment_transactions_restaurant_idempotency")
      .on(table.restaurantId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    uniqueIndex("uq_payment_tx_restaurant_webhook_tx")
      .on(table.restaurantId, table.providerTransactionId)
      .where(
        sql`${table.providerTransactionId} IS NOT NULL AND ${table.transactionType} = 'WEBHOOK'`
      ),
    index("idx_payment_transactions_payment_id").on(table.paymentId),
    index("idx_payment_transactions_restaurant_id").on(table.restaurantId),
    index("idx_payment_transactions_provider_tx_id").on(
      table.providerTransactionId
    ),
    check(
      "chk_payment_transactions_amount_non_negative",
      sql`${table.amountPaise} >= 0`
    ),
  ]
);
