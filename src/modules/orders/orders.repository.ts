import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../../db";
import type { RestaurantSettingsRecord } from "../restaurants/restaurants.repository";
import {
  TokenService,
  type TokenCounterStore,
} from "../tokens/token.service";
import {
  buildStatusTimestampPatch,
  type OrderActorType,
  type OrderStatus,
} from "./order-status.service";
import {
  dailyTokenCounters,
  orderItems,
  orders,
  orderStatusHistory,
  type OrderItemCustomizationSnapshot,
} from "./orders.schema";
import { payments, paymentTransactions } from "../payments/payments.schema";

export type PaymentMethod =
  | "STATIC_UPI_QR"
  | "ONLINE_GATEWAY"
  | "PAY_AT_COUNTER";

export type PaymentStatus =
  | "PENDING"
  | "AWAITING_VERIFICATION"
  | "VERIFIED"
  | "FAILED"
  | "REFUND_PENDING"
  | "REFUNDED"
  | "CANCELLED";

export type PaymentTransactionType =
  | "INITIATION"
  | "WEBHOOK"
  | "MANUAL_VERIFICATION"
  | "CAPTURE"
  | "REFUND";

export type PaymentTransactionStatus = "PENDING" | "SUCCEEDED" | "FAILED";

export interface OrderRecord {
  id: string;
  restaurantId: string;
  orderNumber: string;
  businessDate: string;
  tokenNumber: number | null;
  tokenDisplay: string | null;
  status: OrderStatus;
  customerName: string | null;
  customerPhone: string | null;
  customerNotes: string | null;
  customerAccessTokenHash: string;
  idempotencyKey: string | null;
  subtotalPaise: number;
  taxPaise: number;
  packagingFeePaise: number;
  discountPaise: number;
  totalPaise: number;
  currency: string;
  confirmedAt: Date | null;
  preparingAt: Date | null;
  readyAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItemRecord {
  id: string;
  restaurantId: string;
  orderId: string;
  menuItemId: string | null;
  menuItemVariantId: string | null;
  itemNameSnapshot: string;
  variantNameSnapshot: string | null;
  customizationsSnapshot: OrderItemCustomizationSnapshot[];
  unitPricePaise: number;
  quantity: number;
  lineTotalPaise: number;
  specialInstructions: string | null;
  createdAt: Date;
}

export interface OrderStatusHistoryRecord {
  id: string;
  restaurantId: string;
  orderId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actorType: OrderActorType;
  changedByUserId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface PaymentRecord {
  id: string;
  restaurantId: string;
  orderId: string;
  paymentMethod: PaymentMethod;
  provider: string;
  status: PaymentStatus;
  amountPaise: number;
  currency: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  upiReferenceNumber: string | null;
  verifiedByUserId: string | null;
  verifiedAt: Date | null;
  failureReason: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderWithRelations extends OrderRecord {
  items: OrderItemRecord[];
  statusHistory: OrderStatusHistoryRecord[];
  payments: PaymentRecord[];
}

export interface ReadyPickupTokenView {
  orderId: string;
  orderNumber: string;
  tokenNumber: number;
  tokenDisplay: string;
  readyAt: Date | null;
}

export interface CreateOrderWithPaymentInput {
  restaurantId: string;
  orderNumber: string;
  businessDate: string;
  customerName: string | null;
  customerPhone: string | null;
  customerNotes: string | null;
  customerAccessTokenHash: string;
  idempotencyKey: string | null;
  subtotalPaise: number;
  taxPaise: number;
  packagingFeePaise: number;
  discountPaise: number;
  totalPaise: number;
  currency: string;
  items: Array<{
    menuItemId: string;
    menuItemVariantId: string | null;
    itemNameSnapshot: string;
    variantNameSnapshot: string | null;
    customizationsSnapshot: OrderItemCustomizationSnapshot[];
    unitPricePaise: number;
    quantity: number;
    lineTotalPaise: number;
    specialInstructions: string | null;
  }>;
  payment: {
    paymentMethod: PaymentMethod;
    provider: string;
    status: PaymentStatus;
    providerOrderId: string | null;
    metadata: Record<string, unknown>;
    initiationIdempotencyKey: string | null;
    initiationPayload: Record<string, unknown>;
  };
}

export interface OrdersRepository {
  findOrderByIdempotencyKey(
    restaurantId: string,
    idempotencyKey: string
  ): Promise<OrderWithRelations | null>;
  findOrderByIdInRestaurant(
    restaurantId: string,
    orderId: string
  ): Promise<OrderWithRelations | null>;
  listOrdersByRestaurant(
    restaurantId: string,
    filter?: {
      status?: OrderStatus;
      statuses?: OrderStatus[];
      businessDate?: string;
      fromDate?: string;
      toDate?: string;
      search?: string;
      limit?: number;
      offset?: number;
      sortOrder?: "asc" | "desc";
    }
  ): Promise<OrderWithRelations[]>;
  listReadyPickupTokens(
    restaurantId: string,
    businessDate?: string
  ): Promise<ReadyPickupTokenView[]>;
  createOrderWithPayment(
    input: CreateOrderWithPaymentInput
  ): Promise<OrderWithRelations>;
  transitionOrderStatus(input: {
    restaurantId: string;
    orderId: string;
    fromStatus: OrderStatus;
    toStatus: OrderStatus;
    actorType: OrderActorType;
    changedByUserId: string | null;
    reason: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<OrderWithRelations>;

  findPaymentByIdInRestaurant(
    restaurantId: string,
    paymentId: string
  ): Promise<PaymentRecord | null>;
  findPaymentByProviderOrderId(
    providerOrderId: string
  ): Promise<PaymentRecord | null>;
  listPaymentsByRestaurant(
    restaurantId: string,
    filter?: {
      status?: PaymentStatus;
      paymentMethod?: PaymentMethod;
    }
  ): Promise<PaymentRecord[]>;
  recordUpiReference(input: {
    restaurantId: string;
    paymentId: string;
    upiReferenceNumber: string;
  }): Promise<PaymentRecord>;
  hasWebhookTransaction(
    restaurantId: string,
    providerTransactionId: string
  ): Promise<boolean>;
  confirmPaymentAndAllocateToken(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    restaurantTimezone: string;
    settings: RestaurantSettingsRecord;
    actorType: OrderActorType;
    verifiedByUserId: string | null;
    providerPaymentId: string | null;
    transactionType: PaymentTransactionType;
    providerTransactionId: string | null;
    idempotencyKey: string | null;
    rawPayload: Record<string, unknown>;
    reason: string | null;
  }): Promise<{
    order: OrderWithRelations;
    payment: PaymentRecord;
    alreadyVerified: boolean;
  }>;
  failPayment(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    actorType: OrderActorType;
    changedByUserId: string | null;
    failureReason: string;
    transactionType: PaymentTransactionType;
    providerTransactionId: string | null;
    idempotencyKey: string | null;
    rawPayload: Record<string, unknown>;
  }): Promise<{
    order: OrderWithRelations;
    payment: PaymentRecord;
    alreadyFinalized: boolean;
  }>;
  updateRefundStatus(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    paymentStatus: "REFUND_PENDING" | "REFUNDED";
    orderFromStatus: OrderStatus;
    orderToStatus: "REFUND_PENDING" | "REFUNDED";
    performedByUserId: string;
    reason: string | null;
    providerTransactionId: string | null;
  }): Promise<{
    order: OrderWithRelations;
    payment: PaymentRecord;
  }>;
}

export class DrizzleOrdersRepository implements OrdersRepository {
  private readonly tokenService = new TokenService();

  constructor(private readonly db: Database) {}

  private async hydrateOrders(
    executor: Database,
    orderRows: OrderRecord[]
  ): Promise<OrderWithRelations[]> {
    if (orderRows.length === 0) {
      return [];
    }

    const orderIds = orderRows.map((o) => o.id);
    const [itemRows, historyRows, paymentRows] = await Promise.all([
      executor
        .select()
        .from(orderItems)
        .where(inArray(orderItems.orderId, orderIds))
        .orderBy(asc(orderItems.createdAt)),
      executor
        .select()
        .from(orderStatusHistory)
        .where(inArray(orderStatusHistory.orderId, orderIds))
        .orderBy(asc(orderStatusHistory.createdAt)),
      executor
        .select()
        .from(payments)
        .where(inArray(payments.orderId, orderIds))
        .orderBy(asc(payments.createdAt)),
    ]);

    const itemsByOrder = new Map<string, OrderItemRecord[]>();
    for (const item of itemRows) {
      const list = itemsByOrder.get(item.orderId) ?? [];
      list.push(item);
      itemsByOrder.set(item.orderId, list);
    }

    const historyByOrder = new Map<string, OrderStatusHistoryRecord[]>();
    for (const h of historyRows) {
      const list = historyByOrder.get(h.orderId) ?? [];
      list.push(h);
      historyByOrder.set(h.orderId, list);
    }

    const paymentsByOrder = new Map<string, PaymentRecord[]>();
    for (const p of paymentRows) {
      const list = paymentsByOrder.get(p.orderId) ?? [];
      list.push(p);
      paymentsByOrder.set(p.orderId, list);
    }

    return orderRows.map((order) => ({
      ...order,
      items: itemsByOrder.get(order.id) ?? [],
      statusHistory: historyByOrder.get(order.id) ?? [],
      payments: paymentsByOrder.get(order.id) ?? [],
    }));
  }

  async findOrderByIdempotencyKey(
    restaurantId: string,
    idempotencyKey: string
  ): Promise<OrderWithRelations | null> {
    const [row] = await this.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.restaurantId, restaurantId),
          eq(orders.idempotencyKey, idempotencyKey)
        )
      )
      .limit(1);

    if (!row) return null;
    const hydrated = await this.hydrateOrders(this.db, [row]);
    return hydrated[0] ?? null;
  }

  async findOrderByIdInRestaurant(
    restaurantId: string,
    orderId: string
  ): Promise<OrderWithRelations | null> {
    const [row] = await this.db
      .select()
      .from(orders)
      .where(
        and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId))
      )
      .limit(1);

    if (!row) return null;
    const hydrated = await this.hydrateOrders(this.db, [row]);
    return hydrated[0] ?? null;
  }

  async listOrdersByRestaurant(
    restaurantId: string,
    filter: {
      status?: OrderStatus;
      statuses?: OrderStatus[];
      businessDate?: string;
      fromDate?: string;
      toDate?: string;
      search?: string;
      limit?: number;
      offset?: number;
      sortOrder?: "asc" | "desc";
    } = {}
  ): Promise<OrderWithRelations[]> {
    const conditions = [eq(orders.restaurantId, restaurantId)];

    if (filter.status) {
      conditions.push(eq(orders.status, filter.status));
    }
    if (filter.statuses && filter.statuses.length > 0) {
      conditions.push(inArray(orders.status, filter.statuses));
    }
    if (filter.businessDate) {
      conditions.push(eq(orders.businessDate, filter.businessDate));
    }
    if (filter.fromDate) {
      conditions.push(gte(orders.businessDate, filter.fromDate));
    }
    if (filter.toDate) {
      conditions.push(lte(orders.businessDate, filter.toDate));
    }
    if (filter.search && filter.search.trim().length > 0) {
      const pattern = `%${filter.search.trim()}%`;
      const cond = or(
        ilike(orders.orderNumber, pattern),
        ilike(orders.tokenDisplay, pattern),
        ilike(orders.customerName, pattern)
      );
      if (cond) conditions.push(cond);
    }

    const orderExpr =
      filter.sortOrder === "asc"
        ? asc(orders.createdAt)
        : desc(orders.createdAt);

    const baseQuery = this.db
      .select()
      .from(orders)
      .where(and(...conditions))
      .orderBy(orderExpr);

    const rows =
      filter.limit !== undefined
        ? await baseQuery.limit(filter.limit).offset(filter.offset ?? 0)
        : await baseQuery;

    return this.hydrateOrders(this.db, rows);
  }

  async listReadyPickupTokens(
    restaurantId: string,
    businessDate?: string
  ): Promise<ReadyPickupTokenView[]> {
    const conditions = [
      eq(orders.restaurantId, restaurantId),
      eq(orders.status, "READY"),
      sql`${orders.tokenNumber} IS NOT NULL`,
    ];
    if (businessDate) {
      conditions.push(eq(orders.businessDate, businessDate));
    }

    const rows = await this.db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        tokenNumber: orders.tokenNumber,
        tokenDisplay: orders.tokenDisplay,
        readyAt: orders.readyAt,
      })
      .from(orders)
      .where(and(...conditions))
      .orderBy(asc(orders.readyAt), asc(orders.tokenNumber));

    return rows
      .filter(
        (r): r is ReadyPickupTokenView =>
          r.tokenNumber !== null && r.tokenDisplay !== null
      );
  }

  async createOrderWithPayment(
    input: CreateOrderWithPaymentInput
  ): Promise<OrderWithRelations> {
    const createdOrderId = await this.db.transaction(async (tx) => {
      const [createdOrder] = await tx
        .insert(orders)
        .values({
          restaurantId: input.restaurantId,
          orderNumber: input.orderNumber,
          businessDate: input.businessDate,
          status: "PAYMENT_PENDING",
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          customerNotes: input.customerNotes,
          customerAccessTokenHash: input.customerAccessTokenHash,
          idempotencyKey: input.idempotencyKey,
          subtotalPaise: input.subtotalPaise,
          taxPaise: input.taxPaise,
          packagingFeePaise: input.packagingFeePaise,
          discountPaise: input.discountPaise,
          totalPaise: input.totalPaise,
          currency: input.currency,
        })
        .returning({ id: orders.id });

      if (!createdOrder) {
        throw new Error("Failed to insert order");
      }

      if (input.items.length > 0) {
        await tx.insert(orderItems).values(
          input.items.map((item) => ({
            restaurantId: input.restaurantId,
            orderId: createdOrder.id,
            menuItemId: item.menuItemId,
            menuItemVariantId: item.menuItemVariantId,
            itemNameSnapshot: item.itemNameSnapshot,
            variantNameSnapshot: item.variantNameSnapshot,
            customizationsSnapshot: item.customizationsSnapshot,
            unitPricePaise: item.unitPricePaise,
            quantity: item.quantity,
            lineTotalPaise: item.lineTotalPaise,
            specialInstructions: item.specialInstructions,
          }))
        );
      }

      await tx.insert(orderStatusHistory).values({
        restaurantId: input.restaurantId,
        orderId: createdOrder.id,
        fromStatus: null,
        toStatus: "PAYMENT_PENDING",
        actorType: "CUSTOMER",
        changedByUserId: null,
        reason: "Order placed; awaiting payment verification",
        metadata: {
          paymentMethod: input.payment.paymentMethod,
        },
      });

      const [createdPayment] = await tx
        .insert(payments)
        .values({
          restaurantId: input.restaurantId,
          orderId: createdOrder.id,
          paymentMethod: input.payment.paymentMethod,
          provider: input.payment.provider,
          status: input.payment.status,
          amountPaise: input.totalPaise,
          currency: input.currency,
          providerOrderId: input.payment.providerOrderId,
          metadata: input.payment.metadata,
        })
        .returning({ id: payments.id });

      if (!createdPayment) {
        throw new Error("Failed to create payment record");
      }

      await tx.insert(paymentTransactions).values({
        restaurantId: input.restaurantId,
        paymentId: createdPayment.id,
        transactionType: "INITIATION",
        status: "PENDING",
        amountPaise: input.totalPaise,
        idempotencyKey: input.payment.initiationIdempotencyKey,
        rawPayload: input.payment.initiationPayload,
      });

      return createdOrder.id;
    });

    const full = await this.findOrderByIdInRestaurant(
      input.restaurantId,
      createdOrderId
    );
    if (!full) {
      throw new Error("Created order could not be loaded");
    }
    return full;
  }

  async transitionOrderStatus(input: {
    restaurantId: string;
    orderId: string;
    fromStatus: OrderStatus;
    toStatus: OrderStatus;
    actorType: OrderActorType;
    changedByUserId: string | null;
    reason: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<OrderWithRelations> {
    const now = new Date();
    const timestampPatch = buildStatusTimestampPatch(
      input.toStatus,
      now,
      input.reason
    );

    await this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(orders)
        .set({
          status: input.toStatus,
          ...timestampPatch,
        })
        .where(
          and(
            eq(orders.id, input.orderId),
            eq(orders.restaurantId, input.restaurantId),
            eq(orders.status, input.fromStatus)
          )
        )
        .returning({ id: orders.id });

      if (!updated) {
        throw new Error("Order state changed concurrently; please retry");
      }

      await tx.insert(orderStatusHistory).values({
        restaurantId: input.restaurantId,
        orderId: input.orderId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        actorType: input.actorType,
        changedByUserId: input.changedByUserId,
        reason: input.reason,
        metadata: input.metadata ?? {},
      });
    });

    const full = await this.findOrderByIdInRestaurant(
      input.restaurantId,
      input.orderId
    );
    if (!full) {
      throw new Error("Updated order could not be loaded");
    }
    return full;
  }

  async findPaymentByIdInRestaurant(
    restaurantId: string,
    paymentId: string
  ): Promise<PaymentRecord | null> {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(
        and(eq(payments.id, paymentId), eq(payments.restaurantId, restaurantId))
      )
      .limit(1);
    return row ?? null;
  }

  async findPaymentByProviderOrderId(
    providerOrderId: string
  ): Promise<PaymentRecord | null> {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.providerOrderId, providerOrderId))
      .limit(1);
    return row ?? null;
  }

  async listPaymentsByRestaurant(
    restaurantId: string,
    filter: {
      status?: PaymentStatus;
      paymentMethod?: PaymentMethod;
    } = {}
  ): Promise<PaymentRecord[]> {
    const conditions = [eq(payments.restaurantId, restaurantId)];
    if (filter.status) {
      conditions.push(eq(payments.status, filter.status));
    }
    if (filter.paymentMethod) {
      conditions.push(eq(payments.paymentMethod, filter.paymentMethod));
    }

    return this.db
      .select()
      .from(payments)
      .where(and(...conditions))
      .orderBy(desc(payments.createdAt));
  }

  async recordUpiReference(input: {
    restaurantId: string;
    paymentId: string;
    upiReferenceNumber: string;
  }): Promise<PaymentRecord> {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(payments)
        .set({
          upiReferenceNumber: input.upiReferenceNumber,
          status: "AWAITING_VERIFICATION",
        })
        .where(
          and(
            eq(payments.id, input.paymentId),
            eq(payments.restaurantId, input.restaurantId)
          )
        )
        .returning();

      if (!updated) {
        throw new Error("Payment not found");
      }

      await tx.insert(paymentTransactions).values({
        restaurantId: input.restaurantId,
        paymentId: input.paymentId,
        transactionType: "MANUAL_VERIFICATION",
        status: "PENDING",
        amountPaise: updated.amountPaise,
        providerTransactionId: input.upiReferenceNumber,
        rawPayload: {
          upiReferenceNumber: input.upiReferenceNumber,
          submittedBy: "customer",
        },
      });

      return updated;
    });
  }

  async hasWebhookTransaction(
    restaurantId: string,
    providerTransactionId: string
  ): Promise<boolean> {
    const [existing] = await this.db
      .select({ id: paymentTransactions.id })
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.restaurantId, restaurantId),
          eq(paymentTransactions.transactionType, "WEBHOOK"),
          eq(paymentTransactions.providerTransactionId, providerTransactionId)
        )
      )
      .limit(1);

    return Boolean(existing);
  }

  async confirmPaymentAndAllocateToken(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    restaurantTimezone: string;
    settings: RestaurantSettingsRecord;
    actorType: OrderActorType;
    verifiedByUserId: string | null;
    providerPaymentId: string | null;
    transactionType: PaymentTransactionType;
    providerTransactionId: string | null;
    idempotencyKey: string | null;
    rawPayload: Record<string, unknown>;
    reason: string | null;
  }): Promise<{
    order: OrderWithRelations;
    payment: PaymentRecord;
    alreadyVerified: boolean;
  }> {
    const result = await this.db.transaction(async (tx) => {
      const [payment] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.id, input.paymentId),
            eq(payments.restaurantId, input.restaurantId)
          )
        )
        .limit(1);

      if (!payment) {
        throw new Error("Payment not found");
      }

      const [order] = await tx
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.id, input.orderId),
            eq(orders.restaurantId, input.restaurantId)
          )
        )
        .limit(1);

      if (!order) {
        throw new Error("Order not found");
      }

      if (payment.status === "VERIFIED" && order.tokenNumber !== null) {
        return { payment, alreadyVerified: true };
      }

      const now = new Date();
      let tokenNumber = order.tokenNumber;
      let tokenDisplay = order.tokenDisplay;
      let businessDate = order.businessDate;

      if (tokenNumber === null) {
        const counterStore: TokenCounterStore = {
          incrementDailyCounter: async (restId, bDate) => {
            const [counter] = await tx
              .insert(dailyTokenCounters)
              .values({
                restaurantId: restId,
                businessDate: bDate,
                lastTokenNumber: 1,
              })
              .onConflictDoUpdate({
                target: [
                  dailyTokenCounters.restaurantId,
                  dailyTokenCounters.businessDate,
                ],
                set: {
                  lastTokenNumber: sql`${dailyTokenCounters.lastTokenNumber} + 1`,
                  updatedAt: new Date(),
                },
              })
              .returning({
                lastTokenNumber: dailyTokenCounters.lastTokenNumber,
              });

            if (!counter) {
              throw new Error("Failed to increment daily token counter");
            }
            return counter.lastTokenNumber;
          },
        };

        const allocated = await this.tokenService.allocateNextToken(
          counterStore,
          {
            restaurantId: input.restaurantId,
            timezone: input.restaurantTimezone,
            tokenPrefix: input.settings.tokenPrefix,
            now,
          }
        );

        tokenNumber = allocated.tokenNumber;
        tokenDisplay = allocated.tokenDisplay;
        businessDate = allocated.businessDate;
      }

      const [updatedPayment] = await tx
        .update(payments)
        .set({
          status: "VERIFIED",
          verifiedByUserId: input.verifiedByUserId,
          verifiedAt: now,
          ...(input.providerPaymentId
            ? { providerPaymentId: input.providerPaymentId }
            : {}),
        })
        .where(eq(payments.id, payment.id))
        .returning();

      await tx.insert(paymentTransactions).values({
        restaurantId: input.restaurantId,
        paymentId: payment.id,
        transactionType: input.transactionType,
        status: "SUCCEEDED",
        amountPaise: payment.amountPaise,
        providerTransactionId: input.providerTransactionId,
        idempotencyKey: input.idempotencyKey,
        rawPayload: input.rawPayload,
        performedByUserId: input.verifiedByUserId,
      });

      const fromStatus = order.status;
      const nextStatus: OrderStatus = "CONFIRMED";

      await tx
        .update(orders)
        .set({
          status: nextStatus,
          businessDate,
          tokenNumber,
          tokenDisplay,
          confirmedAt: now,
        })
        .where(eq(orders.id, order.id));

      await tx.insert(orderStatusHistory).values({
        restaurantId: input.restaurantId,
        orderId: order.id,
        fromStatus,
        toStatus: nextStatus,
        actorType: input.actorType,
        changedByUserId: input.verifiedByUserId,
        reason: input.reason ?? "Payment verified and token allocated",
        metadata: {
          paymentId: payment.id,
          tokenNumber,
          tokenDisplay,
          businessDate,
        },
      });

      return {
        payment: updatedPayment ?? payment,
        alreadyVerified: false,
      };
    });

    const fullOrder = await this.findOrderByIdInRestaurant(
      input.restaurantId,
      input.orderId
    );
    if (!fullOrder) {
      throw new Error("Order not found after payment confirmation");
    }

    return {
      order: fullOrder,
      payment: result.payment,
      alreadyVerified: result.alreadyVerified,
    };
  }

  async failPayment(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    actorType: OrderActorType;
    changedByUserId: string | null;
    failureReason: string;
    transactionType: PaymentTransactionType;
    providerTransactionId: string | null;
    idempotencyKey: string | null;
    rawPayload: Record<string, unknown>;
  }): Promise<{
    order: OrderWithRelations;
    payment: PaymentRecord;
    alreadyFinalized: boolean;
  }> {
    const result = await this.db.transaction(async (tx) => {
      const [payment] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.id, input.paymentId),
            eq(payments.restaurantId, input.restaurantId)
          )
        )
        .limit(1);

      if (!payment) {
        throw new Error("Payment not found");
      }

      const [order] = await tx
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.id, input.orderId),
            eq(orders.restaurantId, input.restaurantId)
          )
        )
        .limit(1);

      if (!order) {
        throw new Error("Order not found");
      }

      if (payment.status === "VERIFIED" || payment.status === "FAILED") {
        return { payment, alreadyFinalized: true };
      }

      const [updatedPayment] = await tx
        .update(payments)
        .set({
          status: "FAILED",
          failureReason: input.failureReason,
        })
        .where(eq(payments.id, payment.id))
        .returning();

      await tx.insert(paymentTransactions).values({
        restaurantId: input.restaurantId,
        paymentId: payment.id,
        transactionType: input.transactionType,
        status: "FAILED",
        amountPaise: payment.amountPaise,
        providerTransactionId: input.providerTransactionId,
        idempotencyKey: input.idempotencyKey,
        rawPayload: input.rawPayload,
        performedByUserId: input.changedByUserId,
      });

      if (order.status === "PAYMENT_PENDING") {
        await tx
          .update(orders)
          .set({ status: "PAYMENT_FAILED" })
          .where(eq(orders.id, order.id));

        await tx.insert(orderStatusHistory).values({
          restaurantId: input.restaurantId,
          orderId: order.id,
          fromStatus: "PAYMENT_PENDING",
          toStatus: "PAYMENT_FAILED",
          actorType: input.actorType,
          changedByUserId: input.changedByUserId,
          reason: input.failureReason,
          metadata: { paymentId: payment.id },
        });
      }

      return {
        payment: updatedPayment ?? payment,
        alreadyFinalized: false,
      };
    });

    const fullOrder = await this.findOrderByIdInRestaurant(
      input.restaurantId,
      input.orderId
    );
    if (!fullOrder) {
      throw new Error("Order not found after payment failure");
    }

    return {
      order: fullOrder,
      payment: result.payment,
      alreadyFinalized: result.alreadyFinalized,
    };
  }

  async updateRefundStatus(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    paymentStatus: "REFUND_PENDING" | "REFUNDED";
    orderFromStatus: OrderStatus;
    orderToStatus: "REFUND_PENDING" | "REFUNDED";
    performedByUserId: string;
    reason: string | null;
    providerTransactionId: string | null;
  }): Promise<{
    order: OrderWithRelations;
    payment: PaymentRecord;
  }> {
    const updatedPayment = await this.db.transaction(async (tx) => {
      const [payment] = await tx
        .update(payments)
        .set({ status: input.paymentStatus })
        .where(
          and(
            eq(payments.id, input.paymentId),
            eq(payments.restaurantId, input.restaurantId)
          )
        )
        .returning();

      if (!payment) {
        throw new Error("Payment not found");
      }

      await tx.insert(paymentTransactions).values({
        restaurantId: input.restaurantId,
        paymentId: payment.id,
        transactionType: "REFUND",
        status:
          input.paymentStatus === "REFUNDED" ? "SUCCEEDED" : "PENDING",
        amountPaise: payment.amountPaise,
        providerTransactionId: input.providerTransactionId,
        rawPayload: { reason: input.reason },
        performedByUserId: input.performedByUserId,
      });

      await tx
        .update(orders)
        .set({ status: input.orderToStatus })
        .where(
          and(
            eq(orders.id, input.orderId),
            eq(orders.restaurantId, input.restaurantId)
          )
        );

      await tx.insert(orderStatusHistory).values({
        restaurantId: input.restaurantId,
        orderId: input.orderId,
        fromStatus: input.orderFromStatus,
        toStatus: input.orderToStatus,
        actorType: "STAFF",
        changedByUserId: input.performedByUserId,
        reason: input.reason ?? `Order moved to ${input.orderToStatus}`,
        metadata: { paymentId: payment.id },
      });

      return payment;
    });

    const fullOrder = await this.findOrderByIdInRestaurant(
      input.restaurantId,
      input.orderId
    );
    if (!fullOrder) {
      throw new Error("Order not found after refund update");
    }

    return {
      order: fullOrder,
      payment: updatedPayment,
    };
  }
}
