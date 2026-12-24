import crypto from "node:crypto";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../common/errors/app-error";
import {
  getBusinessDateInTimeZone,
  isWithinOperatingHours,
} from "../../common/utils/timezone";
import type { OrderRealtimeEmitter } from "../../realtime/order-events";
import { generateOpaqueToken, hashOpaqueToken } from "../auth/auth.crypto";
import type { AuthenticatedUser, TenantContext } from "../auth/auth.types";
import { assertPermission, assertTenantScope } from "../auth/tenant-guard";
import type {
  MenuItemVariantRecord,
  MenuRepository,
} from "../menu/menu.repository";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { RestaurantsRepository } from "../restaurants/restaurants.repository";
import type { OrderItemCustomizationSnapshot } from "./orders.schema";
import type {
  OrdersRepository,
  OrderWithRelations,
  PaymentMethod,
} from "./orders.repository";
import {
  assertValidOrderTransition,
  type OrderStatus,
} from "./order-status.service";
import type { PaymentProviderRegistry } from "../payments/payment-provider.registry";

export interface PlaceCustomerOrderItemInput {
  menuItemId: string;
  selectedVariantIds?: string[];
  quantity: number;
  specialInstructions?: string | null;
}

export interface PlaceCustomerOrderInput {
  slug: string;
  paymentMethod: PaymentMethod;
  customerName?: string | null;
  customerPhone?: string | null;
  customerNotes?: string | null;
  idempotencyKey?: string | null;
  items: PlaceCustomerOrderItemInput[];
}

export function sanitizeOrderForCustomer(order: OrderWithRelations) {
  const { customerAccessTokenHash: _hidden, ...safeOrder } = order;
  return {
    ...safeOrder,
    payments: safeOrder.payments.map((p) => ({
      id: p.id,
      paymentMethod: p.paymentMethod,
      provider: p.provider,
      status: p.status,
      amountPaise: p.amountPaise,
      currency: p.currency,
      providerOrderId: p.providerOrderId,
      upiReferenceNumber: p.upiReferenceNumber,
      failureReason: p.failureReason,
      metadata: p.metadata,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
  };
}

export class OrdersService {
  constructor(
    private readonly restaurantsRepo: RestaurantsRepository,
    private readonly menuRepo: MenuRepository,
    private readonly ordersRepo: OrdersRepository,
    private readonly paymentRegistry: PaymentProviderRegistry,
    private readonly realtime: OrderRealtimeEmitter
  ) {}

  async getPublicRestaurantBySlug(slug: string) {
    const restaurant =
      await this.restaurantsRepo.findPublicBySlugWithDetails(slug);
    if (!restaurant || !restaurant.settings) {
      throw new NotFoundError("Restaurant not found");
    }

    const { settings, operatingHours } = restaurant;
    const isCurrentlyOpen = isWithinOperatingHours(
      restaurant.timezone,
      operatingHours
    );

    return {
      id: restaurant.id,
      name: restaurant.name,
      slug: restaurant.slug,
      description: restaurant.description,
      phone: restaurant.phone,
      addressLine1: restaurant.addressLine1,
      addressLine2: restaurant.addressLine2,
      city: restaurant.city,
      state: restaurant.state,
      postalCode: restaurant.postalCode,
      timezone: restaurant.timezone,
      currency: restaurant.currency,
      logoUrl: restaurant.logoUrl,
      isAcceptingOrders: settings.isAcceptingOrders,
      pauseReason: settings.isAcceptingOrders ? null : settings.pauseReason,
      isCurrentlyOpen,
      estimatedPrepMinutes: settings.estimatedPrepMinutes,
      taxPercentageBasisPoints: settings.taxPercentageBasisPoints,
      packagingFeePaise: settings.packagingFeePaise,
      paymentMethods: {
        staticUpiQr: settings.allowStaticUpiQr
          ? {
              enabled: true,
              vpa: settings.staticUpiVpa,
              merchantName: settings.staticUpiMerchantName ?? restaurant.name,
              qrImageUrl: settings.staticUpiQrImageUrl,
            }
          : { enabled: false },
        onlineGateway: settings.allowOnlineGateway
          ? {
              enabled: true,
              provider: settings.onlineGatewayProvider ?? "hmac_gateway",
            }
          : { enabled: false },
        payAtCounter: {
          enabled: settings.allowPayAtCounter,
        },
      },
      operatingHours,
    };
  }

  async getPublicReadyTokens(slug: string) {
    const restaurant =
      await this.restaurantsRepo.findPublicBySlugWithDetails(slug);
    if (!restaurant) {
      throw new NotFoundError("Restaurant not found");
    }

    const businessDate = getBusinessDateInTimeZone(restaurant.timezone);
    const tokens = await this.ordersRepo.listReadyPickupTokens(
      restaurant.id,
      businessDate
    );

    return {
      restaurantId: restaurant.id,
      restaurantSlug: restaurant.slug,
      businessDate,
      readyTokens: tokens,
    };
  }

  async placeCustomerOrder(input: PlaceCustomerOrderInput): Promise<{
    order: ReturnType<typeof sanitizeOrderForCustomer>;
    customerAccessToken: string | null;
    idempotentReplay: boolean;
  }> {
    const restaurant = await this.restaurantsRepo.findPublicBySlugWithDetails(
      input.slug
    );
    if (!restaurant || !restaurant.settings) {
      throw new NotFoundError("Restaurant not found");
    }

    const { settings, operatingHours } = restaurant;
    if (!settings.isAcceptingOrders) {
      throw new ConflictError(
        settings.pauseReason ??
          "Restaurant is currently not accepting new orders"
      );
    }

    if (!isWithinOperatingHours(restaurant.timezone, operatingHours)) {
      throw new ConflictError(
        "Restaurant is currently outside operating hours"
      );
    }

    if (input.idempotencyKey) {
      const existing = await this.ordersRepo.findOrderByIdempotencyKey(
        restaurant.id,
        input.idempotencyKey
      );
      if (existing) {
        return {
          order: sanitizeOrderForCustomer(existing),
          customerAccessToken: null,
          idempotentReplay: true,
        };
      }
    }

    const activeCategories = await this.menuRepo.listCategories(
      restaurant.id,
      true
    );
    const activeCategoryIds = new Set(activeCategories.map((c) => c.id));

    const snapshotItems: Array<{
      menuItemId: string;
      menuItemVariantId: string | null;
      itemNameSnapshot: string;
      variantNameSnapshot: string | null;
      customizationsSnapshot: OrderItemCustomizationSnapshot[];
      unitPricePaise: number;
      quantity: number;
      lineTotalPaise: number;
      specialInstructions: string | null;
    }> = [];

    let subtotalPaise = 0;

    for (const itemInput of input.items) {
      const menuItem = await this.menuRepo.findMenuItemById(
        restaurant.id,
        itemInput.menuItemId
      );

      if (
        !menuItem ||
        !menuItem.isAvailable ||
        !activeCategoryIds.has(menuItem.categoryId)
      ) {
        throw new BadRequestError(
          `Menu item '${itemInput.menuItemId}' is not available for ordering`
        );
      }

      const requestedVariantIds = Array.from(
        new Set(itemInput.selectedVariantIds ?? [])
      );
      const variantsById = new Map<string, MenuItemVariantRecord>();
      for (const variant of menuItem.variants) {
        if (variant.isAvailable) {
          variantsById.set(variant.id, variant);
        }
      }

      const selectedVariants: MenuItemVariantRecord[] = [];
      const singleGroupCounts = new Map<string, number>();

      for (const variantId of requestedVariantIds) {
        const variant = variantsById.get(variantId);
        if (!variant) {
          throw new BadRequestError(
            `Selected option '${variantId}' is unavailable for '${menuItem.name}'`
          );
        }
        if (variant.selectionType === "SINGLE") {
          const count = (singleGroupCounts.get(variant.groupName) ?? 0) + 1;
          singleGroupCounts.set(variant.groupName, count);
          if (count > 1) {
            throw new BadRequestError(
              `Only one option may be selected for '${variant.groupName}' on '${menuItem.name}'`
            );
          }
        }
        selectedVariants.push(variant);
      }

      const deltaSum = selectedVariants.reduce(
        (acc, v) => acc + v.priceDeltaPaise,
        0
      );
      const unitPricePaise = menuItem.basePricePaise + deltaSum;
      if (unitPricePaise < 0) {
        throw new BadRequestError(
          `Computed item price cannot be negative for '${menuItem.name}'`
        );
      }

      const lineTotalPaise = unitPricePaise * itemInput.quantity;
      subtotalPaise += lineTotalPaise;

      const primaryVariant =
        selectedVariants.find((v) => v.selectionType === "SINGLE") ??
        selectedVariants[0] ??
        null;

      snapshotItems.push({
        menuItemId: menuItem.id,
        menuItemVariantId: primaryVariant ? primaryVariant.id : null,
        itemNameSnapshot: menuItem.name,
        variantNameSnapshot: primaryVariant ? primaryVariant.name : null,
        customizationsSnapshot: selectedVariants.map((v) => ({
          groupName: v.groupName,
          optionName: v.name,
          priceDeltaPaise: v.priceDeltaPaise,
        })),
        unitPricePaise,
        quantity: itemInput.quantity,
        lineTotalPaise,
        specialInstructions: itemInput.specialInstructions ?? null,
      });
    }

    const packagingFeePaise = settings.packagingFeePaise;
    const taxPaise = Math.round(
      (subtotalPaise * settings.taxPercentageBasisPoints) / 10000
    );
    const discountPaise = 0;
    const totalPaise =
      subtotalPaise + taxPaise + packagingFeePaise - discountPaise;

    if (totalPaise <= 0) {
      throw new BadRequestError("Order total must be greater than zero");
    }

    const now = new Date();
    const businessDate = getBusinessDateInTimeZone(restaurant.timezone, now);
    const orderNumber = `ORD-${businessDate.replace(/-/g, "")}-${crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase()}`;

    const provider = this.paymentRegistry.getByMethod(input.paymentMethod);
    const paymentInit = await provider.initiatePayment({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      orderNumber,
      amountPaise: totalPaise,
      currency: restaurant.currency,
      settings,
    });

    const rawCustomerToken = generateOpaqueToken(24);
    const customerAccessTokenHash = hashOpaqueToken(rawCustomerToken);

    const created = await this.ordersRepo.createOrderWithPayment({
      restaurantId: restaurant.id,
      orderNumber,
      businessDate,
      customerName: input.customerName ?? null,
      customerPhone: input.customerPhone ?? null,
      customerNotes: input.customerNotes ?? null,
      customerAccessTokenHash,
      idempotencyKey: input.idempotencyKey ?? null,
      subtotalPaise,
      taxPaise,
      packagingFeePaise,
      discountPaise,
      totalPaise,
      currency: restaurant.currency,
      items: snapshotItems,
      payment: {
        paymentMethod: paymentInit.paymentMethod,
        provider: paymentInit.provider,
        status: paymentInit.initialPaymentStatus,
        providerOrderId: paymentInit.providerOrderId,
        metadata: paymentInit.metadata,
        initiationIdempotencyKey: input.idempotencyKey
          ? `init:${input.idempotencyKey}`
          : null,
        initiationPayload: {
          method: paymentInit.paymentMethod,
          provider: paymentInit.provider,
        },
      },
    });

    await this.realtime.emitOrderCreated({
      orderId: created.id,
      restaurantId: created.restaurantId,
      orderNumber: created.orderNumber,
      status: created.status,
      tokenNumber: created.tokenNumber,
      tokenDisplay: created.tokenDisplay,
      updatedAt: created.updatedAt.toISOString(),
    });

    return {
      order: sanitizeOrderForCustomer(created),
      customerAccessToken: rawCustomerToken,
      idempotentReplay: false,
    };
  }

  private async verifyCustomerOrderAccess(
    slug: string,
    orderId: string,
    rawAccessToken: string | undefined
  ) {
    const restaurant =
      await this.restaurantsRepo.findPublicBySlugWithDetails(slug);
    if (!restaurant) {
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

    return { restaurant, order };
  }

  async getCustomerOrder(
    slug: string,
    orderId: string,
    rawAccessToken: string | undefined
  ) {
    const { order } = await this.verifyCustomerOrderAccess(
      slug,
      orderId,
      rawAccessToken
    );
    return sanitizeOrderForCustomer(order);
  }

  async getCustomerOrderTracking(
    slug: string,
    orderId: string,
    rawAccessToken: string | undefined
  ) {
    const { restaurant, order } = await this.verifyCustomerOrderAccess(
      slug,
      orderId,
      rawAccessToken
    );

    return {
      orderId: order.id,
      restaurantId: restaurant.id,
      restaurantSlug: restaurant.slug,
      orderNumber: order.orderNumber,
      businessDate: order.businessDate,
      status: order.status,
      tokenNumber: order.tokenNumber,
      tokenDisplay: order.tokenDisplay,
      estimatedPrepMinutes: restaurant.settings?.estimatedPrepMinutes ?? 15,
      confirmedAt: order.confirmedAt,
      preparingAt: order.preparingAt,
      readyAt: order.readyAt,
      completedAt: order.completedAt,
      cancelledAt: order.cancelledAt,
      cancellationReason: order.cancellationReason,
      statusHistory: order.statusHistory.map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        reason: h.reason,
        createdAt: h.createdAt,
      })),
    };
  }

  async listStaffOrders(
    tenant: TenantContext,
    restaurantId: string,
    filter: {
      status?: OrderStatus;
      businessDate?: string;
      search?: string;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_READ);
    const orders = await this.ordersRepo.listOrdersByRestaurant(
      tenant.restaurantId,
      filter
    );
    return orders.map(sanitizeOrderForCustomer);
  }

  async getStaffOrder(
    tenant: TenantContext,
    restaurantId: string,
    orderId: string
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_READ);

    const order = await this.ordersRepo.findOrderByIdInRestaurant(
      tenant.restaurantId,
      orderId
    );
    if (!order) {
      throw new NotFoundError("Order not found");
    }
    return sanitizeOrderForCustomer(order);
  }

  async transitionOrderStatusByStaff(
    tenant: TenantContext,
    actor: AuthenticatedUser,
    restaurantId: string,
    orderId: string,
    input: {
      status: OrderStatus;
      reason?: string | null;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_WRITE);

    const existing = await this.ordersRepo.findOrderByIdInRestaurant(
      tenant.restaurantId,
      orderId
    );
    if (!existing) {
      throw new NotFoundError("Order not found");
    }

    if (input.status === "CONFIRMED" && existing.status === "PAYMENT_PENDING") {
      throw new BadRequestError(
        "Pending orders must be confirmed via payment verification"
      );
    }

    assertValidOrderTransition(existing.status, input.status);

    const updated = await this.ordersRepo.transitionOrderStatus({
      restaurantId: tenant.restaurantId,
      orderId,
      fromStatus: existing.status,
      toStatus: input.status,
      actorType: "STAFF",
      changedByUserId: actor.userId,
      reason: input.reason ?? null,
    });

    await this.realtime.emitOrderStatusChanged({
      orderId: updated.id,
      restaurantId: updated.restaurantId,
      orderNumber: updated.orderNumber,
      status: updated.status,
      fromStatus: existing.status,
      businessDate: updated.businessDate,
      tokenNumber: updated.tokenNumber,
      tokenDisplay: updated.tokenDisplay,
      updatedAt: updated.updatedAt.toISOString(),
    });

    return sanitizeOrderForCustomer(updated);
  }
}
