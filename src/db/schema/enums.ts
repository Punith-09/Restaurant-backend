import { pgEnum } from "drizzle-orm/pg-core";

export const orderStatusEnum = pgEnum("order_status", [
  "PAYMENT_PENDING",
  "PAYMENT_FAILED",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "COMPLETED",
  "CANCELLED",
  "REFUND_PENDING",
  "REFUNDED",
]);

export const paymentMethodEnum = pgEnum("payment_method", [
  "STATIC_UPI_QR",
  "ONLINE_GATEWAY",
  "PAY_AT_COUNTER",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "PENDING",
  "AWAITING_VERIFICATION",
  "VERIFIED",
  "FAILED",
  "REFUND_PENDING",
  "REFUNDED",
  "CANCELLED",
]);

export const paymentTransactionTypeEnum = pgEnum("payment_transaction_type", [
  "INITIATION",
  "WEBHOOK",
  "MANUAL_VERIFICATION",
  "CAPTURE",
  "REFUND",
]);

export const paymentTransactionStatusEnum = pgEnum(
  "payment_transaction_status",
  ["PENDING", "SUCCEEDED", "FAILED"]
);

export const staffStatusEnum = pgEnum("staff_status", [
  "ACTIVE",
  "INVITED",
  "SUSPENDED",
]);

export const foodTypeEnum = pgEnum("food_type", [
  "VEG",
  "NON_VEG",
  "EGG",
  "VEGAN",
]);

export const orderActorTypeEnum = pgEnum("order_actor_type", [
  "SYSTEM",
  "CUSTOMER",
  "STAFF",
  "PAYMENT_WEBHOOK",
]);

export const variantSelectionTypeEnum = pgEnum("variant_selection_type", [
  "SINGLE",
  "MULTIPLE",
]);

export const outboxStatusEnum = pgEnum("outbox_status", [
  "PENDING",
  "PUBLISHED",
  "FAILED",
]);
