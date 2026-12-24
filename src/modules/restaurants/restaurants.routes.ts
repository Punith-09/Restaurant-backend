import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { RestaurantsService } from "./restaurants.service";

const restaurantIdParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
});

const createRestaurantBodySchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Slug must contain lowercase letters, numbers, and hyphens only"
    ),
  description: z.string().trim().max(1000).nullable().optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  email: z.string().trim().email().max(255).nullable().optional(),
  addressLine1: z.string().trim().max(255).nullable().optional(),
  addressLine2: z.string().trim().max(255).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  state: z.string().trim().max(100).nullable().optional(),
  postalCode: z.string().trim().max(20).nullable().optional(),
  timezone: z.string().trim().min(1).max(64).default("Asia/Kolkata"),
  gstNumber: z.string().trim().max(20).nullable().optional(),
  fssaiLicenseNumber: z.string().trim().max(20).nullable().optional(),
  owner: z
    .object({
      email: z.string().trim().email().max(255),
      fullName: z.string().trim().min(2).max(120),
      password: z.string().min(8).max(128),
      phone: z.string().trim().max(20).nullable().optional(),
    })
    .optional(),
});

const updateRestaurantBodySchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    phone: z.string().trim().max(20).nullable().optional(),
    email: z.string().trim().email().max(255).nullable().optional(),
    addressLine1: z.string().trim().max(255).nullable().optional(),
    addressLine2: z.string().trim().max(255).nullable().optional(),
    city: z.string().trim().max(100).nullable().optional(),
    state: z.string().trim().max(100).nullable().optional(),
    postalCode: z.string().trim().max(20).nullable().optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    gstNumber: z.string().trim().max(20).nullable().optional(),
    fssaiLicenseNumber: z.string().trim().max(20).nullable().optional(),
    logoUrl: z.string().trim().url().nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided for update",
  });

const timeRegex = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const updateSettingsBodySchema = z
  .object({
    isAcceptingOrders: z.boolean().optional(),
    pauseReason: z.string().trim().max(255).nullable().optional(),
    autoConfirmPaidOrders: z.boolean().optional(),
    allowStaticUpiQr: z.boolean().optional(),
    staticUpiVpa: z.string().trim().max(120).nullable().optional(),
    staticUpiMerchantName: z.string().trim().max(120).nullable().optional(),
    staticUpiQrImageUrl: z.string().trim().url().nullable().optional(),
    allowOnlineGateway: z.boolean().optional(),
    onlineGatewayProvider: z.string().trim().max(50).nullable().optional(),
    allowPayAtCounter: z.boolean().optional(),
    tokenPrefix: z.string().trim().max(10).optional(),
    estimatedPrepMinutes: z.number().int().min(0).max(240).optional(),
    taxPercentageBasisPoints: z.number().int().min(0).max(10000).optional(),
    packagingFeePaise: z.number().int().min(0).max(1000000).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one setting field must be provided",
  });

const updateOperatingHoursBodySchema = z.object({
  hours: z
    .array(
      z.object({
        dayOfWeek: z.number().int().min(0).max(6),
        isClosed: z.boolean(),
        openTime: z
          .string()
          .regex(timeRegex, "openTime must be in HH:MM or HH:MM:SS format"),
        closeTime: z
          .string()
          .regex(timeRegex, "closeTime must be in HH:MM or HH:MM:SS format"),
      })
    )
    .min(1)
    .max(7),
});

const pauseOrdersBodySchema = z.object({
  reason: z.string().trim().max(255).nullable().optional(),
});

export function createRestaurantsRouter(
  restaurantsService: RestaurantsService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router();

  router.post(
    "/",
    authMiddleware.requireAuth,
    authMiddleware.requirePlatformAdmin,
    validateRequest({ body: createRestaurantBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const created = await restaurantsService.createRestaurant(
        req.auth!,
        req.body as z.infer<typeof createRestaurantBodySchema>
      );

      res.status(201).json({
        success: true,
        data: created,
      });
    })
  );

  router.get(
    "/",
    authMiddleware.requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const items = await restaurantsService.listRestaurants(req.auth!);
      res.status(200).json({
        success: true,
        data: items,
      });
    })
  );

  router.get(
    "/:restaurantId",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.RESTAURANTS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const restaurant = await restaurantsService.getRestaurantById(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({
        success: true,
        data: restaurant,
      });
    })
  );

  router.patch(
    "/:restaurantId",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.RESTAURANTS_UPDATE),
    validateRequest({ body: updateRestaurantBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const updated = await restaurantsService.updateRestaurant(
        req.tenant!,
        req.params.restaurantId!,
        req.body as z.infer<typeof updateRestaurantBodySchema>
      );
      res.status(200).json({
        success: true,
        data: updated,
      });
    })
  );

  router.get(
    "/:restaurantId/settings",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.SETTINGS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const settings = await restaurantsService.getSettings(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({
        success: true,
        data: settings,
      });
    })
  );

  router.patch(
    "/:restaurantId/settings",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.SETTINGS_WRITE),
    validateRequest({ body: updateSettingsBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const updated = await restaurantsService.updateSettings(
        req.tenant!,
        req.params.restaurantId!,
        req.body as z.infer<typeof updateSettingsBodySchema>
      );
      res.status(200).json({
        success: true,
        data: updated,
      });
    })
  );

  router.get(
    "/:restaurantId/operating-hours",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.RESTAURANTS_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const hours = await restaurantsService.getOperatingHours(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({
        success: true,
        data: hours,
      });
    })
  );

  router.put(
    "/:restaurantId/operating-hours",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.SETTINGS_WRITE),
    validateRequest({ body: updateOperatingHoursBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { hours } = req.body as z.infer<
        typeof updateOperatingHoursBodySchema
      >;
      const updated = await restaurantsService.updateOperatingHours(
        req.tenant!,
        req.params.restaurantId!,
        hours
      );
      res.status(200).json({
        success: true,
        data: updated,
      });
    })
  );

  router.post(
    "/:restaurantId/orders/pause",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_PAUSE),
    validateRequest({ body: pauseOrdersBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { reason } = req.body as z.infer<typeof pauseOrdersBodySchema>;
      const updated = await restaurantsService.pauseOrders(
        req.tenant!,
        req.params.restaurantId!,
        reason
      );
      res.status(200).json({
        success: true,
        data: updated,
      });
    })
  );

  router.post(
    "/:restaurantId/orders/resume",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantIdParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ORDERS_PAUSE),
    asyncHandler(async (req: Request, res: Response) => {
      const updated = await restaurantsService.resumeOrders(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({
        success: true,
        data: updated,
      });
    })
  );

  return router;
}
