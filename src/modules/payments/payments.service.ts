import crypto from "node:crypto";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "../../common/errors/app-error";
import type { OrderRealtimeEmitter } from "../../realtime/order-events";
import { hashOpaqueToken } from "../auth/auth.crypto";
import type { AuthenticatedUser, TenantContext } from "../auth/auth.types";
import { assertPermission, assertTenantScope } from "../auth/tenant-guard";
import type {
  OrdersRepository,
  PaymentMethod,
  PaymentStatus,
} from "../orders/orders.repository";
import { sanitizeOrderForCustomer } from "../orders/orders.service";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { RestaurantsRepository } from "../restaurants/restaurants.repository";
import type { PaymentProviderRegistry } from "./payment-provider.registry";

export class PaymentsService {
  constructor(
    private readonly restaurantsRepo: RestaurantsRepository,
    private readonly ordersRepo: OrdersRepository,
    private readonly paymentRegistry: PaymentProviderRegistry,
    private readonly realtime: OrderRealtimeEmitter
  ) {}

  private async verifyCustomerOrderToken(
    slug: string,
    orderId: string,
    rawAccessToken: string | undefined
  ) {
    const restaurant =
      await this.restaurantsRepo.findPublicBySlugWithDetails(slug);
    if (!restaurant || !restaurant.settings) {
      throw new NotFoundError("Restaurant not found");
    }

    if (!rawAccessToken || rawAccessToken.trim().length === 0) {
      throw new ForbiddenError("Order access token is required");
    }

    const order = await this.ordersRepo.findOrderByIdInRestaurant(
      restaurant.id,
      orderId
    );
    if (!order) {
      throw new NotFoundError("Order not found");
    }

    const presentedHash = hashOpaqueToken(rawAccessToken.trim());
    const bufA = Buffer.from(presentedHash, "utf8");
    const bufB = Buffer.from(order.customerAccessTokenHash, "utf8");
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      throw new ForbiddenError("You do not have access to this order");
    }

    return { restaurant, settings: restaurant.settings, order };
  }

  /**
   * Customer submits a UPI UTR / transaction reference for manual verification.
   * Never confirms the order or generates a token automatically.
   */
  async submitStaticUpiReference(input: {
    slug: string;
    orderId: string;
    rawAccessToken: string | undefined;
    upiReferenceNumber: string;
  }) {
    const { restaurant, order } = await this.verifyCustomerOrderToken(
      input.slug,
      input.orderId,
      input.rawAccessToken
    );

    const payment = order.payments.find(
      (p) => p.paymentMethod === "STATIC_UPI_QR"
    );
    if (!payment) {
      throw new BadRequestError(
        "This order does not use Static UPI QR payment"
      );
    }

    if (payment.status === "VERIFIED") {
      throw new BadRequestError("Payment has already been verified");
    }
    if (payment.status !== "AWAITING_VERIFICATION" && payment.status !== "PENDING") {
      throw new BadRequestError(
        `Cannot submit UPI reference when payment is in status ${payment.status}`
      );
    }

    const updatedPayment = await this.ordersRepo.recordUpiReference({
      restaurantId: restaurant.id,
      paymentId: payment.id,
      upiReferenceNumber: input.upiReferenceNumber.trim(),
    });

    await this.realtime.emitPaymentUpdated({
      paymentId: updatedPayment.id,
      orderId: order.id,
      restaurantId: restaurant.id,
      status: updatedPayment.status,
      paymentMethod: updatedPayment.paymentMethod,
    });

    return {
      payment: updatedPayment,
      orderStatus: order.status,
      tokenNumber: order.tokenNumber,
      message:
        "UPI reference recorded. Awaiting restaurant staff verification before token issuance.",
    };
  }

  /**
   * Verifies an online payment gateway checkout callback using HMAC signature
   * verification on the backend before confirming the order and allocating a token.
   */
  async verifyOnlineGatewayCheckout(input: {
    slug: string;
    orderId: string;
    rawAccessToken: string | undefined;
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
    idempotencyKey?: string | null;
  }) {
    const { restaurant, settings, order } = await this.verifyCustomerOrderToken(
      input.slug,
      input.orderId,
      input.rawAccessToken
    );

    const payment = order.payments.find(
      (p) => p.paymentMethod === "ONLINE_GATEWAY"
    );
    if (!payment) {
      throw new BadRequestError(
        "This order does not use Online Gateway payment"
      );
    }

    if (payment.providerOrderId !== input.providerOrderId) {
      throw new BadRequestError("Provider order ID mismatch");
    }

    const provider = this.paymentRegistry.getByMethod("ONLINE_GATEWAY");
    if (
      !provider.verifyCheckoutSignature ||
      !provider.verifyCheckoutSignature({
        providerOrderId: input.providerOrderId,
        providerPaymentId: input.providerPaymentId,
        signature: input.signature,
      })
    ) {
      throw new ForbiddenError("Invalid payment gateway signature");
    }

    const result = await this.ordersRepo.confirmPaymentAndAllocateToken({
      restaurantId: restaurant.id,
      paymentId: payment.id,
      orderId: order.id,
      restaurantTimezone: restaurant.timezone,
      settings,
      actorType: "SYSTEM",
      verifiedByUserId: null,
      providerPaymentId: input.providerPaymentId,
      transactionType: "CAPTURE",
      providerTransactionId: input.providerPaymentId,
      idempotencyKey:
        input.idempotencyKey ?? `capture:${input.providerPaymentId}`,
      rawPayload: {
        providerOrderId: input.providerOrderId,
        providerPaymentId: input.providerPaymentId,
      },
      reason: "Online gateway checkout signature verified",
    });

    if (!result.alreadyVerified) {
      await this.realtime.emitPaymentUpdated({
        paymentId: result.payment.id,
        orderId: result.order.id,
        restaurantId: restaurant.id,
        status: result.payment.status,
        paymentMethod: result.payment.paymentMethod,
      });
      await this.realtime.emitOrderStatusChanged({
        orderId: result.order.id,
        restaurantId: result.order.restaurantId,
        orderNumber: result.order.orderNumber,
        status: result.order.status,
        fromStatus: "PAYMENT_PENDING",
        businessDate: result.order.businessDate,
        tokenNumber: result.order.tokenNumber,
        tokenDisplay: result.order.tokenDisplay,
        updatedAt: result.order.updatedAt.toISOString(),
      });
    }

    return {
      order: sanitizeOrderForCustomer(result.order),
      payment: result.payment,
      alreadyVerified: result.alreadyVerified,
    };
  }

  /**
   * Handles signed payment gateway webhooks idempotently.
   */
  async processGatewayWebhook(input: {
    provider: string;
    rawBody: string;
    signature: string | undefined;
  }) {
    const provider = this.paymentRegistry.getByMethod("ONLINE_GATEWAY");
    if (!provider.verifyAndParseWebhook) {
      throw new BadRequestError("Webhook handling is not supported");
    }

    const event = provider.verifyAndParseWebhook({
      rawBody: input.rawBody,
      signature: input.signature,
    });
    if (!event) {
      throw new BadRequestError("Unable to parse webhook event");
    }

    const payment = await this.ordersRepo.findPaymentByProviderOrderId(
      event.providerOrderId
    );
    if (!payment) {
      throw new NotFoundError(
        `No payment found for providerOrderId '${event.providerOrderId}'`
      );
    }

    const alreadyProcessed = await this.ordersRepo.hasWebhookTransaction(
      payment.restaurantId,
      event.eventId
    );
    if (alreadyProcessed) {
      return {
        processed: false,
        deduplicated: true,
        eventId: event.eventId,
      };
    }

    const restaurant = await this.restaurantsRepo.findByIdWithDetails(
      payment.restaurantId
    );
    if (!restaurant || !restaurant.settings) {
      throw new NotFoundError("Restaurant not found for payment");
    }

    if (event.amountPaise !== payment.amountPaise) {
      throw new BadRequestError("Webhook amount mismatch");
    }

    if (event.eventType === "payment.captured") {
      const result = await this.ordersRepo.confirmPaymentAndAllocateToken({
        restaurantId: payment.restaurantId,
        paymentId: payment.id,
        orderId: payment.orderId,
        restaurantTimezone: restaurant.timezone,
        settings: restaurant.settings,
        actorType: "PAYMENT_WEBHOOK",
        verifiedByUserId: null,
        providerPaymentId: event.providerPaymentId,
        transactionType: "WEBHOOK",
        providerTransactionId: event.eventId,
        idempotencyKey: `webhook:${event.eventId}`,
        rawPayload: event.rawPayload,
        reason: `Webhook ${event.eventType} verified`,
      });

      if (!result.alreadyVerified) {
        await this.realtime.emitPaymentUpdated({
          paymentId: result.payment.id,
          orderId: result.order.id,
          restaurantId: payment.restaurantId,
          status: result.payment.status,
          paymentMethod: result.payment.paymentMethod,
        });
        await this.realtime.emitOrderStatusChanged({
          orderId: result.order.id,
          restaurantId: result.order.restaurantId,
          orderNumber: result.order.orderNumber,
          status: result.order.status,
          fromStatus: "PAYMENT_PENDING",
          businessDate: result.order.businessDate,
          tokenNumber: result.order.tokenNumber,
          tokenDisplay: result.order.tokenDisplay,
          updatedAt: result.order.updatedAt.toISOString(),
        });
      }

      return {
        processed: true,
        deduplicated: false,
        eventId: event.eventId,
        orderId: result.order.id,
        tokenDisplay: result.order.tokenDisplay,
      };
    }

    const failed = await this.ordersRepo.failPayment({
      restaurantId: payment.restaurantId,
      paymentId: payment.id,
      orderId: payment.orderId,
      actorType: "PAYMENT_WEBHOOK",
      changedByUserId: null,
      failureReason: event.failureReason ?? "Payment failed at gateway",
      transactionType: "WEBHOOK",
      providerTransactionId: event.eventId,
      idempotencyKey: `webhook:${event.eventId}`,
      rawPayload: event.rawPayload,
    });

    if (!failed.alreadyFinalized) {
      await this.realtime.emitPaymentUpdated({
        paymentId: failed.payment.id,
        orderId: failed.order.id,
        restaurantId: payment.restaurantId,
        status: failed.payment.status,
        paymentMethod: failed.payment.paymentMethod,
      });
      await this.realtime.emitOrderStatusChanged({
        orderId: failed.order.id,
        restaurantId: failed.order.restaurantId,
        orderNumber: failed.order.orderNumber,
        status: failed.order.status,
        fromStatus: "PAYMENT_PENDING",
        businessDate: failed.order.businessDate,
        tokenNumber: failed.order.tokenNumber,
        tokenDisplay: failed.order.tokenDisplay,
        updatedAt: failed.order.updatedAt.toISOString(),
      });
    }

    return {
      processed: true,
      deduplicated: false,
      eventId: event.eventId,
      orderId: failed.order.id,
    };
  }

  async listPayments(
    tenant: TenantContext,
    restaurantId: string,
    filter: {
      status?: PaymentStatus;
      paymentMethod?: PaymentMethod;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.PAYMENTS_READ);
    return this.ordersRepo.listPaymentsByRestaurant(
      tenant.restaurantId,
      filter
    );
  }

  async verifyPaymentByStaff(
    tenant: TenantContext,
    actor: AuthenticatedUser,
    restaurantId: string,
    paymentId: string,
    input: {
      decision: "APPROVE" | "REJECT";
      reason?: string | null;
      upiReferenceNumber?: string | null;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.PAYMENTS_VERIFY);

    const payment = await this.ordersRepo.findPaymentByIdInRestaurant(
      tenant.restaurantId,
      paymentId
    );
    if (!payment) {
      throw new NotFoundError("Payment not found");
    }

    if (payment.status === "VERIFIED") {
      throw new BadRequestError("Payment is already verified");
    }
    if (payment.status === "FAILED" || payment.status === "CANCELLED") {
      throw new BadRequestError(
        `Cannot verify payment in status ${payment.status}`
      );
    }

    const restaurant = await this.restaurantsRepo.findByIdWithDetails(
      tenant.restaurantId
    );
    if (!restaurant || !restaurant.settings) {
      throw new NotFoundError("Restaurant settings not found");
    }

    if (input.decision === "APPROVE") {
      const result = await this.ordersRepo.confirmPaymentAndAllocateToken({
        restaurantId: tenant.restaurantId,
        paymentId: payment.id,
        orderId: payment.orderId,
        restaurantTimezone: restaurant.timezone,
        settings: restaurant.settings,
        actorType: "STAFF",
        verifiedByUserId: actor.userId,
        providerPaymentId:
          input.upiReferenceNumber ?? payment.upiReferenceNumber,
        transactionType: "MANUAL_VERIFICATION",
        providerTransactionId:
          input.upiReferenceNumber ?? payment.upiReferenceNumber,
        idempotencyKey: `staff-verify:${payment.id}`,
        rawPayload: {
          decision: "APPROVE",
          reason: input.reason ?? null,
          upiReferenceNumber:
            input.upiReferenceNumber ?? payment.upiReferenceNumber,
        },
        reason: input.reason ?? "Manually verified by restaurant staff",
      });

      await this.realtime.emitPaymentUpdated({
        paymentId: result.payment.id,
        orderId: result.order.id,
        restaurantId: tenant.restaurantId,
        status: result.payment.status,
        paymentMethod: result.payment.paymentMethod,
      });
      await this.realtime.emitOrderStatusChanged({
        orderId: result.order.id,
        restaurantId: result.order.restaurantId,
        orderNumber: result.order.orderNumber,
        status: result.order.status,
        fromStatus: "PAYMENT_PENDING",
        businessDate: result.order.businessDate,
        tokenNumber: result.order.tokenNumber,
        tokenDisplay: result.order.tokenDisplay,
        updatedAt: result.order.updatedAt.toISOString(),
      });

      return {
        order: sanitizeOrderForCustomer(result.order),
        payment: result.payment,
      };
    }

    const rejected = await this.ordersRepo.failPayment({
      restaurantId: tenant.restaurantId,
      paymentId: payment.id,
      orderId: payment.orderId,
      actorType: "STAFF",
      changedByUserId: actor.userId,
      failureReason:
        input.reason ?? "Payment could not be verified by restaurant staff",
      transactionType: "MANUAL_VERIFICATION",
      providerTransactionId: payment.upiReferenceNumber,
      idempotencyKey: `staff-reject:${payment.id}`,
      rawPayload: {
        decision: "REJECT",
        reason: input.reason ?? null,
      },
    });

    await this.realtime.emitPaymentUpdated({
      paymentId: rejected.payment.id,
      orderId: rejected.order.id,
      restaurantId: tenant.restaurantId,
      status: rejected.payment.status,
      paymentMethod: rejected.payment.paymentMethod,
    });
    await this.realtime.emitOrderStatusChanged({
      orderId: rejected.order.id,
      restaurantId: rejected.order.restaurantId,
      orderNumber: rejected.order.orderNumber,
      status: rejected.order.status,
      fromStatus: "PAYMENT_PENDING",
      businessDate: rejected.order.businessDate,
      tokenNumber: rejected.order.tokenNumber,
      tokenDisplay: rejected.order.tokenDisplay,
      updatedAt: rejected.order.updatedAt.toISOString(),
    });

    return {
      order: sanitizeOrderForCustomer(rejected.order),
      payment: rejected.payment,
    };
  }

  async updateRefund(
    tenant: TenantContext,
    actor: AuthenticatedUser,
    restaurantId: string,
    paymentId: string,
    input: {
      status: "REFUND_PENDING" | "REFUNDED";
      reason?: string | null;
      providerTransactionId?: string | null;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.PAYMENTS_VERIFY);

    const payment = await this.ordersRepo.findPaymentByIdInRestaurant(
      tenant.restaurantId,
      paymentId
    );
    if (!payment) {
      throw new NotFoundError("Payment not found");
    }

    const order = await this.ordersRepo.findOrderByIdInRestaurant(
      tenant.restaurantId,
      payment.orderId
    );
    if (!order) {
      throw new NotFoundError("Order not found");
    }

    if (
      input.status === "REFUND_PENDING" &&
      payment.status !== "VERIFIED"
    ) {
      throw new BadRequestError("Only verified payments can enter refund");
    }
    if (
      input.status === "REFUNDED" &&
      payment.status !== "REFUND_PENDING" &&
      payment.status !== "VERIFIED"
    ) {
      throw new BadRequestError(
        `Cannot mark payment as REFUNDED from status ${payment.status}`
      );
    }

    const updated = await this.ordersRepo.updateRefundStatus({
      restaurantId: tenant.restaurantId,
      paymentId: payment.id,
      orderId: order.id,
      paymentStatus: input.status,
      orderFromStatus: order.status,
      orderToStatus: input.status,
      performedByUserId: actor.userId,
      reason: input.reason ?? null,
      providerTransactionId: input.providerTransactionId ?? null,
    });

    await this.realtime.emitPaymentUpdated({
      paymentId: updated.payment.id,
      orderId: updated.order.id,
      restaurantId: tenant.restaurantId,
      status: updated.payment.status,
      paymentMethod: updated.payment.paymentMethod,
    });
    await this.realtime.emitOrderStatusChanged({
      orderId: updated.order.id,
      restaurantId: updated.order.restaurantId,
      orderNumber: updated.order.orderNumber,
      status: updated.order.status,
      fromStatus: order.status,
      businessDate: updated.order.businessDate,
      tokenNumber: updated.order.tokenNumber,
      tokenDisplay: updated.order.tokenDisplay,
      updatedAt: updated.order.updatedAt.toISOString(),
    });

    return {
      order: sanitizeOrderForCustomer(updated.order),
      payment: updated.payment,
    };
  }
}
