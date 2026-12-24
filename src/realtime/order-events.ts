import crypto from "node:crypto";
import type { OrderStatus } from "../modules/orders/order-status.service";
import type { ReadyPickupTokenView } from "../modules/orders/orders.repository";
import { getLogger } from "../common/logger/logger";
import {
  type OutboxRepository,
  OutboxRelay,
} from "./outbox.repository";
import { getSocketServer, SocketRooms } from "./socket";

export const REALTIME_EVENTS = {
  ORDER_CREATED: "order.created",
  ORDER_CONFIRMED: "order.confirmed",
  ORDER_PREPARING: "order.preparing",
  ORDER_READY: "order.ready",
  ORDER_COMPLETED: "order.completed",
  ORDER_CANCELLED: "order.cancelled",
  PAYMENT_UPDATED: "payment.updated",
  READY_TOKENS_UPDATED: "ready-tokens.updated",
  RESTAURANT_AVAILABILITY_UPDATED: "restaurant.availability.updated",
} as const;

export interface OrderRealtimePayload {
  orderId: string;
  restaurantId: string;
  orderNumber: string;
  status: OrderStatus;
  tokenNumber: number | null;
  tokenDisplay: string | null;
  updatedAt: string;
}

export interface PaymentRealtimePayload {
  paymentId: string;
  orderId: string;
  restaurantId: string;
  status: string;
  paymentMethod: string;
}

export interface RestaurantAvailabilityPayload {
  restaurantId: string;
  isAcceptingOrders?: boolean;
  pauseReason?: string | null;
  menuItemId?: string;
  isMenuItemAvailable?: boolean;
  reason: "ORDER_PAUSE_CHANGED" | "SETTINGS_UPDATED" | "MENU_AVAILABILITY_CHANGED";
  updatedAt: string;
}

export interface ReadyTokensProvider {
  listReadyPickupTokens(
    restaurantId: string,
    businessDate?: string
  ): Promise<ReadyPickupTokenView[]>;
}

export interface OrderRealtimeEmitter {
  emitOrderCreated(payload: OrderRealtimePayload): Promise<void>;
  emitOrderStatusChanged(
    payload: OrderRealtimePayload & {
      fromStatus: OrderStatus | null;
      businessDate?: string;
    }
  ): Promise<void>;
  emitPickupBoardUpdated(
    restaurantId: string,
    businessDate?: string
  ): Promise<void>;
  emitPaymentUpdated(payload: PaymentRealtimePayload): Promise<void>;
  emitRestaurantAvailabilityUpdated(
    payload: RestaurantAvailabilityPayload
  ): Promise<void>;
}

function mapStatusToEventName(status: OrderStatus): string | null {
  switch (status) {
    case "CONFIRMED":
      return REALTIME_EVENTS.ORDER_CONFIRMED;
    case "PREPARING":
      return REALTIME_EVENTS.ORDER_PREPARING;
    case "READY":
      return REALTIME_EVENTS.ORDER_READY;
    case "COMPLETED":
      return REALTIME_EVENTS.ORDER_COMPLETED;
    case "CANCELLED":
      return REALTIME_EVENTS.ORDER_CANCELLED;
    default:
      return null;
  }
}

export class SocketOrderRealtimeEmitter implements OrderRealtimeEmitter {
  private readonly relay: OutboxRelay | null;

  constructor(
    private readonly readyTokensProvider?: ReadyTokensProvider,
    private readonly outboxRepo?: OutboxRepository
  ) {
    this.relay = outboxRepo ? new OutboxRelay(outboxRepo, getSocketServer) : null;
  }

  private async dispatchEvent(input: {
    restaurantId: string;
    eventName: string;
    aggregateType: string;
    aggregateId: string;
    targetRooms: string[];
    payload: Record<string, unknown>;
  }): Promise<void> {
    const eventId = crypto.randomUUID();
    const enrichedPayload = {
      ...input.payload,
      eventId,
      eventName: input.eventName,
    };

    if (this.outboxRepo && this.relay) {
      try {
        const record = await this.outboxRepo.enqueue({
          restaurantId: input.restaurantId,
          eventId,
          eventName: input.eventName,
          aggregateType: input.aggregateType,
          aggregateId: input.aggregateId,
          targetRooms: input.targetRooms,
          payload: input.payload,
        });
        await this.relay.publishRecord(record);
        return;
      } catch (err) {
        getLogger().warn(
          { err, eventName: input.eventName },
          "Outbox enqueue/publish failed; falling back to direct emit"
        );
      }
    }

    const io = getSocketServer();
    if (!io) return;
    for (const room of input.targetRooms) {
      io.to(room).emit(input.eventName, enrichedPayload);
    }
  }

  async emitOrderCreated(payload: OrderRealtimePayload): Promise<void> {
    await this.dispatchEvent({
      restaurantId: payload.restaurantId,
      eventName: REALTIME_EVENTS.ORDER_CREATED,
      aggregateType: "ORDER",
      aggregateId: payload.orderId,
      targetRooms: [SocketRooms.restaurantStaff(payload.restaurantId)],
      payload: { ...payload },
    });
  }

  async emitOrderStatusChanged(
    payload: OrderRealtimePayload & {
      fromStatus: OrderStatus | null;
      businessDate?: string;
    }
  ): Promise<void> {
    const specificEvent = mapStatusToEventName(payload.status);
    const targetRooms = [
      SocketRooms.restaurantStaff(payload.restaurantId),
      SocketRooms.orderTracker(payload.restaurantId, payload.orderId),
    ];

    if (specificEvent) {
      await this.dispatchEvent({
        restaurantId: payload.restaurantId,
        eventName: specificEvent,
        aggregateType: "ORDER",
        aggregateId: payload.orderId,
        targetRooms,
        payload: {
          orderId: payload.orderId,
          restaurantId: payload.restaurantId,
          orderNumber: payload.orderNumber,
          fromStatus: payload.fromStatus,
          status: payload.status,
          tokenNumber: payload.tokenNumber,
          tokenDisplay: payload.tokenDisplay,
          updatedAt: payload.updatedAt,
        },
      });
    }

    if (payload.status === "READY" || payload.fromStatus === "READY") {
      await this.emitPickupBoardUpdated(
        payload.restaurantId,
        payload.businessDate
      );
    }
  }

  async emitPickupBoardUpdated(
    restaurantId: string,
    businessDate?: string
  ): Promise<void> {
    const readyTokens = this.readyTokensProvider
      ? await this.readyTokensProvider.listReadyPickupTokens(
          restaurantId,
          businessDate
        )
      : [];

    await this.dispatchEvent({
      restaurantId,
      eventName: REALTIME_EVENTS.READY_TOKENS_UPDATED,
      aggregateType: "PICKUP_BOARD",
      aggregateId: restaurantId,
      targetRooms: [
        SocketRooms.restaurantStaff(restaurantId),
        SocketRooms.restaurantPickupBoard(restaurantId),
      ],
      payload: {
        restaurantId,
        businessDate: businessDate ?? null,
        readyTokens: readyTokens.map((t) => ({
          orderId: t.orderId,
          orderNumber: t.orderNumber,
          tokenNumber: t.tokenNumber,
          tokenDisplay: t.tokenDisplay,
          readyAt: t.readyAt,
        })),
        updatedAt: new Date().toISOString(),
      },
    });
  }

  async emitPaymentUpdated(payload: PaymentRealtimePayload): Promise<void> {
    await this.dispatchEvent({
      restaurantId: payload.restaurantId,
      eventName: REALTIME_EVENTS.PAYMENT_UPDATED,
      aggregateType: "PAYMENT",
      aggregateId: payload.paymentId,
      targetRooms: [
        SocketRooms.restaurantStaff(payload.restaurantId),
        SocketRooms.orderTracker(payload.restaurantId, payload.orderId),
      ],
      payload: { ...payload, updatedAt: new Date().toISOString() },
    });
  }

  async emitRestaurantAvailabilityUpdated(
    payload: RestaurantAvailabilityPayload
  ): Promise<void> {
    await this.dispatchEvent({
      restaurantId: payload.restaurantId,
      eventName: REALTIME_EVENTS.RESTAURANT_AVAILABILITY_UPDATED,
      aggregateType: "RESTAURANT",
      aggregateId: payload.restaurantId,
      targetRooms: [
        SocketRooms.restaurantStaff(payload.restaurantId),
        SocketRooms.restaurantPickupBoard(payload.restaurantId),
      ],
      payload: { ...payload },
    });
  }
}
