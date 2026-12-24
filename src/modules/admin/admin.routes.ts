import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import type { MenuService } from "../menu/menu.service";
import type { OrdersService } from "../orders/orders.service";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { AdminService } from "./admin.service";

const restaurantParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
});

const orderParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  orderId: z.string().uuid("Invalid order ID"),
});

const menuItemParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  menuItemId: z.string().uuid("Invalid menu item ID"),
});

const orderStatusValues = [
  "PAYMENT_PENDING",
  "PAYMENT_FAILED",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "COMPLETED",
  "CANCELLED",
  "REFUND_PENDING",
  "REFUNDED",
] as const;

const historyQuerySchema = z.object({
  status: z.enum(orderStatusValues).optional(),
  businessDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "businessDate must be YYYY-MM-DD")
    .optional(),
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "fromDate must be YYYY-MM-DD")
    .optional(),
  toDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "toDate must be YYYY-MM-DD")
    .optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const analyticsQuerySchema = z.object({
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "fromDate must be YYYY-MM-DD")
    .optional(),
  toDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "toDate must be YYYY-MM-DD")
    .optional(),
});

const transitionStatusBodySchema = z.object({
  status: z.enum(orderStatusValues),
  reason: z.string().trim().max(500).nullable().optional(),
});

const availabilityBodySchema = z.object({
  isAvailable: z.boolean(),
});

export function createAdminRouter(
  adminService: AdminService,
  ordersService: OrdersService,
  menuService: MenuService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/dashboard",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await adminService.getDashboardSummary(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.get(
    "/orders/incoming",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await adminService.getIncomingOrders(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.get(
    "/orders/ready",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await adminService.getReadyOrders(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.get(
    "/orders/history",
    authMiddleware.requireAuth,
    validateRequest({
      params: restaurantParamsSchema,
      query: historyQuerySchema,
    }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await adminService.getOrderHistory(
        req.tenant!,
        req.params.restaurantId!,
        req.query as z.infer<typeof historyQuerySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.patch(
    "/orders/:orderId/status",
    authMiddleware.requireAuth,
    validateRequest({ params: orderParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_WRITE),
    validateRequest({ body: transitionStatusBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await ordersService.transitionOrderStatusByStaff(
        req.tenant!,
        req.auth!,
        req.params.restaurantId!,
        req.params.orderId!,
        req.body as z.infer<typeof transitionStatusBodySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.patch(
    "/menu-items/:menuItemId/availability",
    authMiddleware.requireAuth,
    validateRequest({ params: menuItemParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    validateRequest({ body: availabilityBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { isAvailable } = req.body as z.infer<
        typeof availabilityBodySchema
      >;
      const data = await menuService.setMenuItemAvailability(
        req.tenant!,
        req.params.restaurantId!,
        req.params.menuItemId!,
        isAvailable
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.get(
    "/analytics/sales",
    authMiddleware.requireAuth,
    validateRequest({
      params: restaurantParamsSchema,
      query: analyticsQuerySchema,
    }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ANALYTICS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await adminService.getSalesAnalytics(
        req.tenant!,
        req.params.restaurantId!,
        req.query as z.infer<typeof analyticsQuerySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  return router;
}
