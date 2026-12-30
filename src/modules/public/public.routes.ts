import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import { getEnv } from "../../config/env";
import type { MenuService } from "../menu/menu.service";
import type { OrdersService } from "../orders/orders.service";
import type { PaymentsService } from "../payments/payments.service";

const slugParamsSchema = z.object({
  slug: z.string().trim().min(1).max(120),
});

const orderParamsSchema = z.object({
  slug: z.string().trim().min(1).max(120),
  orderId: z.string().uuid("Invalid order ID"),
});

const publicMenuQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  categoryId: z.string().uuid().optional(),
  foodType: z.enum(["VEG", "NON_VEG", "EGG", "VEGAN"]).optional(),
});

const createOrderBodySchema = z.object({
  paymentMethod: z.enum(["STATIC_UPI_QR", "ONLINE_GATEWAY", "PAY_AT_COUNTER"]),
  customerName: z.string().trim().min(1).max(120).nullable().optional(),
  customerPhone: z.string().trim().min(6).max(20).nullable().optional(),
  customerNotes: z.string().trim().max(500).nullable().optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        selectedVariantIds: z.array(z.string().uuid()).max(20).optional(),
        quantity: z.number().int().min(1).max(50),
        specialInstructions: z.string().trim().max(250).nullable().optional(),
      })
    )
    .min(1, "At least one item is required")
    .max(50),
});

const upiReferenceBodySchema = z.object({
  upiReferenceNumber: z
    .string()
    .trim()
    .min(4, "UPI reference number must be at least 4 characters")
    .max(100),
});

const verifyGatewayBodySchema = z.object({
  providerOrderId: z.string().trim().min(1).max(160),
  providerPaymentId: z.string().trim().min(1).max(160),
  signature: z.string().trim().min(16).max(256),
});

function extractCustomerOrderAccessToken(
  req: Request,
  orderId: string
): string | undefined {
  const headerToken = req.header("x-order-access-token");
  if (headerToken && headerToken.trim().length > 0) {
    return headerToken.trim();
  }

  const cookieName = `ro_order_${orderId}`;
  const cookieVal = req.cookies?.[cookieName];
  if (typeof cookieVal === "string" && cookieVal.trim().length > 0) {
    return cookieVal.trim();
  }

  return undefined;
}

export function createPublicRouter(
  ordersService: OrdersService,
  menuService: MenuService,
  paymentsService: PaymentsService
): Router {
  const router = Router();
  const env = getEnv();

  router.get(
    "/restaurants/:slug",
    validateRequest({ params: slugParamsSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await ordersService.getPublicRestaurantBySlug(
        req.params.slug!
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.get(
    "/restaurants/:slug/menu",
    validateRequest({
      params: slugParamsSchema,
      query: publicMenuQuerySchema,
    }),
    asyncHandler(async (req: Request, res: Response) => {
      const restaurant = await ordersService.getPublicRestaurantBySlug(
        req.params.slug!
      );
      const menu = await menuService.getPublicMenu(
        restaurant.id,
        req.query as z.infer<typeof publicMenuQuerySchema>
      );
      res.status(200).json({
        success: true,
        data: {
          restaurant: {
            id: restaurant.id,
            name: restaurant.name,
            slug: restaurant.slug,
            currency: restaurant.currency,
            isAcceptingOrders: restaurant.isAcceptingOrders,
            isCurrentlyOpen: restaurant.isCurrentlyOpen,
          },
          ...menu,
        },
      });
    })
  );

  router.get(
    "/restaurants/:slug/ready-tokens",
    validateRequest({ params: slugParamsSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await ordersService.getPublicReadyTokens(req.params.slug!);
      res.status(200).json({ success: true, data });
    })
  );

  router.post(
    "/restaurants/:slug/orders",
    validateRequest({
      params: slugParamsSchema,
      body: createOrderBodySchema,
    }),
    asyncHandler(async (req: Request, res: Response) => {
      const idempotencyKey = req.header("idempotency-key") ?? null;
      const body = req.body as z.infer<typeof createOrderBodySchema>;

      const result = await ordersService.placeCustomerOrder({
        slug: req.params.slug!,
        paymentMethod: body.paymentMethod,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        customerNotes: body.customerNotes,
        idempotencyKey,
        items: body.items,
      });

      if (result.customerAccessToken) {
        res.cookie(`ro_order_${result.order.id}`, result.customerAccessToken, {
          httpOnly: true,
          sameSite: env.NODE_ENV === "production" ? "none" : "lax",
          secure: env.NODE_ENV === "production",
          path: "/",
          maxAge: 24 * 60 * 60 * 1000,
          ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
        });
      }

      res.status(result.idempotentReplay ? 200 : 201).json({
        success: true,
        data: {
          order: result.order,
          ...(result.customerAccessToken
            ? { customerAccessToken: result.customerAccessToken }
            : {}),
          idempotentReplay: result.idempotentReplay,
        },
      });
    })
  );

  router.get(
    "/restaurants/:slug/orders/:orderId",
    validateRequest({ params: orderParamsSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const token = extractCustomerOrderAccessToken(req, req.params.orderId!);
      const data = await ordersService.getCustomerOrder(
        req.params.slug!,
        req.params.orderId!,
        token
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.get(
    "/restaurants/:slug/orders/:orderId/track",
    validateRequest({ params: orderParamsSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const token = extractCustomerOrderAccessToken(req, req.params.orderId!);
      const data = await ordersService.getCustomerOrderTracking(
        req.params.slug!,
        req.params.orderId!,
        token
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.post(
    "/restaurants/:slug/orders/:orderId/payment/upi-reference",
    validateRequest({
      params: orderParamsSchema,
      body: upiReferenceBodySchema,
    }),
    asyncHandler(async (req: Request, res: Response) => {
      const token = extractCustomerOrderAccessToken(req, req.params.orderId!);
      const { upiReferenceNumber } = req.body as z.infer<
        typeof upiReferenceBodySchema
      >;
      const data = await paymentsService.submitStaticUpiReference({
        slug: req.params.slug!,
        orderId: req.params.orderId!,
        rawAccessToken: token,
        upiReferenceNumber,
      });
      res.status(200).json({ success: true, data });
    })
  );

  router.post(
    "/restaurants/:slug/orders/:orderId/payment/verify-gateway",
    validateRequest({
      params: orderParamsSchema,
      body: verifyGatewayBodySchema,
    }),
    asyncHandler(async (req: Request, res: Response) => {
      const token = extractCustomerOrderAccessToken(req, req.params.orderId!);
      const body = req.body as z.infer<typeof verifyGatewayBodySchema>;
      const data = await paymentsService.verifyOnlineGatewayCheckout({
        slug: req.params.slug!,
        orderId: req.params.orderId!,
        rawAccessToken: token,
        providerOrderId: body.providerOrderId,
        providerPaymentId: body.providerPaymentId,
        signature: body.signature,
        idempotencyKey: req.header("idempotency-key") ?? null,
      });
      res.status(200).json({ success: true, data });
    })
  );

  return router;
}
