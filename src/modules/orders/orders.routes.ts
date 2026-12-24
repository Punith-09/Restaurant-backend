import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { OrdersService } from "./orders.service";

const restaurantParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
});

const orderParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  orderId: z.string().uuid("Invalid order ID"),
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

const listOrdersQuerySchema = z.object({
  status: z.enum(orderStatusValues).optional(),
  businessDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "businessDate must be YYYY-MM-DD")
    .optional(),
  search: z.string().trim().max(100).optional(),
});

const transitionStatusBodySchema = z.object({
  status: z.enum(orderStatusValues),
  reason: z.string().trim().max(500).nullable().optional(),
});

export function createStaffOrdersRouter(
  ordersService: OrdersService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    authMiddleware.requireAuth,
    validateRequest({
      params: restaurantParamsSchema,
      query: listOrdersQuerySchema,
    }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await ordersService.listStaffOrders(
        req.tenant!,
        req.params.restaurantId!,
        req.query as z.infer<typeof listOrdersQuerySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.get(
    "/:orderId",
    authMiddleware.requireAuth,
    validateRequest({ params: orderParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await ordersService.getStaffOrder(
        req.tenant!,
        req.params.restaurantId!,
        req.params.orderId!
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.patch(
    "/:orderId/status",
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

  return router;
}
