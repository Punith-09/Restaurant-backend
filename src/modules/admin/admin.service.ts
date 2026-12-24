import { NotFoundError } from "../../common/errors/app-error";
import { getBusinessDateInTimeZone } from "../../common/utils/timezone";
import type { TenantContext } from "../auth/auth.types";
import { assertPermission, assertTenantScope } from "../auth/tenant-guard";
import type { MenuRepository } from "../menu/menu.repository";
import type { OrderStatus } from "../orders/order-status.service";
import type {
  OrdersRepository,
  OrderWithRelations,
} from "../orders/orders.repository";
import { sanitizeOrderForCustomer } from "../orders/orders.service";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { RestaurantsRepository } from "../restaurants/restaurants.repository";

const EXCLUDED_FROM_REVENUE = new Set<OrderStatus>([
  "PAYMENT_PENDING",
  "PAYMENT_FAILED",
  "CANCELLED",
  "REFUND_PENDING",
  "REFUNDED",
]);

function addDaysToIsoDate(isoDate: string, daysDelta: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + daysDelta));
  return dt.toISOString().slice(0, 10);
}

export class AdminService {
  constructor(
    private readonly restaurantsRepo: RestaurantsRepository,
    private readonly menuRepo: MenuRepository,
    private readonly ordersRepo: OrdersRepository
  ) {}

  async getDashboardSummary(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_READ);

    const restaurant = await this.restaurantsRepo.findByIdWithDetails(
      tenant.restaurantId
    );
    if (!restaurant || !restaurant.settings) {
      throw new NotFoundError("Restaurant not found");
    }

    const businessDate = getBusinessDateInTimeZone(restaurant.timezone);

    const [todayOrders, readyTokens, menuItems, pendingPayments] =
      await Promise.all([
        this.ordersRepo.listOrdersByRestaurant(tenant.restaurantId, {
          businessDate,
        }),
        this.ordersRepo.listReadyPickupTokens(
          tenant.restaurantId,
          businessDate
        ),
        this.menuRepo.listMenuItems(tenant.restaurantId),
        this.ordersRepo.listPaymentsByRestaurant(tenant.restaurantId, {
          status: "AWAITING_VERIFICATION",
        }),
      ]);

    const statusCounts: Record<OrderStatus, number> = {
      PAYMENT_PENDING: 0,
      PAYMENT_FAILED: 0,
      CONFIRMED: 0,
      PREPARING: 0,
      READY: 0,
      COMPLETED: 0,
      CANCELLED: 0,
      REFUND_PENDING: 0,
      REFUNDED: 0,
    };

    let grossSalesPaise = 0;
    let taxCollectedPaise = 0;
    let packagingCollectedPaise = 0;
    let paidOrdersCount = 0;

    for (const order of todayOrders) {
      statusCounts[order.status] += 1;
      if (!EXCLUDED_FROM_REVENUE.has(order.status)) {
        paidOrdersCount += 1;
        grossSalesPaise += order.totalPaise;
        taxCollectedPaise += order.taxPaise;
        packagingCollectedPaise += order.packagingFeePaise;
      }
    }

    const unavailableMenuItemsCount = menuItems.filter(
      (i) => !i.isAvailable
    ).length;

    return {
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      timezone: restaurant.timezone,
      businessDate,
      isAcceptingOrders: restaurant.settings.isAcceptingOrders,
      pauseReason: restaurant.settings.isAcceptingOrders
        ? null
        : restaurant.settings.pauseReason,
      counts: {
        totalToday: todayOrders.length,
        paidToday: paidOrdersCount,
        incomingPending: statusCounts.PAYMENT_PENDING,
        confirmed: statusCounts.CONFIRMED,
        preparing: statusCounts.PREPARING,
        ready: statusCounts.READY,
        completed: statusCounts.COMPLETED,
        cancelled: statusCounts.CANCELLED,
        pendingVerificationPayments: pendingPayments.length,
        unavailableMenuItems: unavailableMenuItemsCount,
        totalMenuItems: menuItems.length,
      },
      revenue: {
        currency: restaurant.currency,
        grossSalesPaise,
        taxCollectedPaise,
        packagingCollectedPaise,
        averageOrderValuePaise:
          paidOrdersCount > 0 ? Math.round(grossSalesPaise / paidOrdersCount) : 0,
      },
      readyTokens,
    };
  }

  async getIncomingOrders(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_READ);

    const orders = await this.ordersRepo.listOrdersByRestaurant(
      tenant.restaurantId,
      {
        statuses: ["PAYMENT_PENDING", "CONFIRMED", "PREPARING"],
        sortOrder: "asc",
      }
    );

    return orders.map(sanitizeOrderForCustomer);
  }

  async getReadyOrders(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_READ);

    const orders = await this.ordersRepo.listOrdersByRestaurant(
      tenant.restaurantId,
      {
        status: "READY",
        sortOrder: "asc",
      }
    );

    return orders.map(sanitizeOrderForCustomer);
  }

  async getOrderHistory(
    tenant: TenantContext,
    restaurantId: string,
    filter: {
      status?: OrderStatus;
      businessDate?: string;
      fromDate?: string;
      toDate?: string;
      search?: string;
      limit?: number;
      offset?: number;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_READ);

    const orders = await this.ordersRepo.listOrdersByRestaurant(
      tenant.restaurantId,
      {
        ...filter,
        sortOrder: "desc",
      }
    );

    return orders.map(sanitizeOrderForCustomer);
  }

  async getSalesAnalytics(
    tenant: TenantContext,
    restaurantId: string,
    query: {
      fromDate?: string;
      toDate?: string;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ANALYTICS_READ);

    const restaurant = await this.restaurantsRepo.findByIdWithDetails(
      tenant.restaurantId
    );
    if (!restaurant) {
      throw new NotFoundError("Restaurant not found");
    }

    const todayDate = getBusinessDateInTimeZone(restaurant.timezone);
    const toDate = query.toDate ?? todayDate;
    const fromDate = query.fromDate ?? addDaysToIsoDate(toDate, -6);

    const orders = await this.ordersRepo.listOrdersByRestaurant(
      tenant.restaurantId,
      {
        fromDate,
        toDate,
        sortOrder: "asc",
      }
    );

    return this.computeAnalytics(restaurant.currency, fromDate, toDate, orders);
  }

  private computeAnalytics(
    currency: string,
    fromDate: string,
    toDate: string,
    orders: OrderWithRelations[]
  ) {
    let totalOrders = 0;
    let paidOrders = 0;
    let completedOrders = 0;
    let cancelledOrders = 0;
    let refundedOrders = 0;
    let grossRevenuePaise = 0;
    let taxPaise = 0;
    let packagingFeePaise = 0;

    const paymentMethodTotals = new Map<
      string,
      { count: number; revenuePaise: number }
    >();
    const dailyTotals = new Map<
      string,
      {
        businessDate: string;
        totalOrders: number;
        paidOrders: number;
        revenuePaise: number;
      }
    >();
    const itemStats = new Map<
      string,
      {
        itemName: string;
        quantitySold: number;
        revenuePaise: number;
      }
    >();

    for (const order of orders) {
      totalOrders += 1;
      if (order.status === "COMPLETED") completedOrders += 1;
      if (order.status === "CANCELLED") cancelledOrders += 1;
      if (order.status === "REFUNDED" || order.status === "REFUND_PENDING") {
        refundedOrders += 1;
      }

      const dayEntry = dailyTotals.get(order.businessDate) ?? {
        businessDate: order.businessDate,
        totalOrders: 0,
        paidOrders: 0,
        revenuePaise: 0,
      };
      dayEntry.totalOrders += 1;

      if (!EXCLUDED_FROM_REVENUE.has(order.status)) {
        paidOrders += 1;
        grossRevenuePaise += order.totalPaise;
        taxPaise += order.taxPaise;
        packagingFeePaise += order.packagingFeePaise;

        dayEntry.paidOrders += 1;
        dayEntry.revenuePaise += order.totalPaise;

        const method = order.payments[0]?.paymentMethod ?? "UNKNOWN";
        const methodStats = paymentMethodTotals.get(method) ?? {
          count: 0,
          revenuePaise: 0,
        };
        methodStats.count += 1;
        methodStats.revenuePaise += order.totalPaise;
        paymentMethodTotals.set(method, methodStats);

        for (const item of order.items) {
          const existingItem = itemStats.get(item.itemNameSnapshot) ?? {
            itemName: item.itemNameSnapshot,
            quantitySold: 0,
            revenuePaise: 0,
          };
          existingItem.quantitySold += item.quantity;
          existingItem.revenuePaise += item.lineTotalPaise;
          itemStats.set(item.itemNameSnapshot, existingItem);
        }
      }

      dailyTotals.set(order.businessDate, dayEntry);
    }

    const topSellingItems = Array.from(itemStats.values())
      .sort((a, b) => b.quantitySold - a.quantitySold || b.revenuePaise - a.revenuePaise)
      .slice(0, 10);

    return {
      currency,
      range: { fromDate, toDate },
      summary: {
        totalOrders,
        paidOrders,
        completedOrders,
        cancelledOrders,
        refundedOrders,
        grossRevenuePaise,
        taxPaise,
        packagingFeePaise,
        averageOrderValuePaise:
          paidOrders > 0 ? Math.round(grossRevenuePaise / paidOrders) : 0,
      },
      paymentMethodBreakdown: Array.from(paymentMethodTotals.entries()).map(
        ([paymentMethod, stats]) => ({
          paymentMethod,
          ...stats,
        })
      ),
      dailySeries: Array.from(dailyTotals.values()).sort((a, b) =>
        a.businessDate.localeCompare(b.businessDate)
      ),
      topSellingItems,
    };
  }
}
