import { BadRequestError } from "../../common/errors/app-error";

export type OrderStatus =
  | "PAYMENT_PENDING"
  | "PAYMENT_FAILED"
  | "CONFIRMED"
  | "PREPARING"
  | "READY"
  | "COMPLETED"
  | "CANCELLED"
  | "REFUND_PENDING"
  | "REFUNDED";

export type OrderActorType =
  | "SYSTEM"
  | "CUSTOMER"
  | "STAFF"
  | "PAYMENT_WEBHOOK";

const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PAYMENT_PENDING: ["CONFIRMED", "PAYMENT_FAILED", "CANCELLED"],
  PAYMENT_FAILED: ["PAYMENT_PENDING", "CANCELLED"],
  CONFIRMED: ["PREPARING", "CANCELLED", "REFUND_PENDING"],
  PREPARING: ["READY", "CANCELLED", "REFUND_PENDING"],
  READY: ["COMPLETED", "CANCELLED", "REFUND_PENDING"],
  COMPLETED: ["REFUND_PENDING"],
  CANCELLED: ["REFUND_PENDING"],
  REFUND_PENDING: ["REFUNDED"],
  REFUNDED: [],
};

export function canTransitionOrderStatus(
  fromStatus: OrderStatus,
  toStatus: OrderStatus
): boolean {
  return ALLOWED_TRANSITIONS[fromStatus].includes(toStatus);
}

export function assertValidOrderTransition(
  fromStatus: OrderStatus,
  toStatus: OrderStatus
): void {
  if (fromStatus === toStatus) {
    throw new BadRequestError(`Order is already in status ${toStatus}`);
  }
  if (!canTransitionOrderStatus(fromStatus, toStatus)) {
    throw new BadRequestError(
      `Invalid order status transition from ${fromStatus} to ${toStatus}`
    );
  }
}

export function getAllowedNextStatuses(
  fromStatus: OrderStatus
): readonly OrderStatus[] {
  return ALLOWED_TRANSITIONS[fromStatus];
}

export function buildStatusTimestampPatch(
  toStatus: OrderStatus,
  now: Date,
  reason?: string | null
): Partial<{
  confirmedAt: Date;
  preparingAt: Date;
  readyAt: Date;
  completedAt: Date;
  cancelledAt: Date;
  cancellationReason: string | null;
}> {
  switch (toStatus) {
    case "CONFIRMED":
      return { confirmedAt: now };
    case "PREPARING":
      return { preparingAt: now };
    case "READY":
      return { readyAt: now };
    case "COMPLETED":
      return { completedAt: now };
    case "CANCELLED":
      return {
        cancelledAt: now,
        ...(reason !== undefined ? { cancellationReason: reason } : {}),
      };
    default:
      return {};
  }
}
