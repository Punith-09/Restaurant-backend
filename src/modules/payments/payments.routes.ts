import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { PaymentsService } from "./payments.service";

const restaurantParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
});

const paymentParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  paymentId: z.string().uuid("Invalid payment ID"),
});

const listPaymentsQuerySchema = z.object({
  status: z
    .enum([
      "PENDING",
      "AWAITING_VERIFICATION",
      "VERIFIED",
      "FAILED",
      "REFUND_PENDING",
      "REFUNDED",
      "CANCELLED",
    ])
    .optional(),
  paymentMethod: z
    .enum(["STATIC_UPI_QR", "ONLINE_GATEWAY", "PAY_AT_COUNTER"])
    .optional(),
});

const verifyPaymentBodySchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  reason: z.string().trim().max(500).nullable().optional(),
  upiReferenceNumber: z.string().trim().max(100).nullable().optional(),
});

const refundBodySchema = z.object({
  status: z.enum(["REFUND_PENDING", "REFUNDED"]),
  reason: z.string().trim().max(500).nullable().optional(),
  providerTransactionId: z.string().trim().max(160).nullable().optional(),
});

const webhookParamsSchema = z.object({
  provider: z.string().trim().min(1).max(50),
});

export function createStaffPaymentsRouter(
  paymentsService: PaymentsService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    authMiddleware.requireAuth,
    validateRequest({
      params: restaurantParamsSchema,
      query: listPaymentsQuerySchema,
    }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.PAYMENTS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await paymentsService.listPayments(
        req.tenant!,
        req.params.restaurantId!,
        req.query as z.infer<typeof listPaymentsQuerySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.post(
    "/:paymentId/verify",
    authMiddleware.requireAuth,
    validateRequest({ params: paymentParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.PAYMENTS_VERIFY),
    validateRequest({ body: verifyPaymentBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await paymentsService.verifyPaymentByStaff(
        req.tenant!,
        req.auth!,
        req.params.restaurantId!,
        req.params.paymentId!,
        req.body as z.infer<typeof verifyPaymentBodySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.post(
    "/:paymentId/refund",
    authMiddleware.requireAuth,
    validateRequest({ params: paymentParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.PAYMENTS_VERIFY),
    validateRequest({ body: refundBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await paymentsService.updateRefund(
        req.tenant!,
        req.auth!,
        req.params.restaurantId!,
        req.params.paymentId!,
        req.body as z.infer<typeof refundBodySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  return router;
}

export function createPaymentWebhookRouter(
  paymentsService: PaymentsService
): Router {
  const router = Router();

  router.post(
    "/:provider",
    validateRequest({ params: webhookParamsSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const reqWithRaw = req as Request & { rawBody?: string };
      const rawBody = reqWithRaw.rawBody ?? JSON.stringify(req.body ?? {});
      const signature = req.header("x-webhook-signature");

      const data = await paymentsService.processGatewayWebhook({
        provider: req.params.provider!,
        rawBody,
        signature,
      });

      res.status(200).json({ success: true, data });
    })
  );

  return router;
}
