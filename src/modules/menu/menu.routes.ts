import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { MenuService } from "./menu.service";

const restaurantParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
});

const categoryParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  categoryId: z.string().uuid("Invalid category ID"),
});

const menuItemParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  menuItemId: z.string().uuid("Invalid menu item ID"),
});

const variantParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  menuItemId: z.string().uuid("Invalid menu item ID"),
  variantId: z.string().uuid("Invalid variant ID"),
});

const createCategoryBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
});

const updateCategoryBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one field is required",
  });

const listMenuItemsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  categoryId: z.string().uuid().optional(),
  foodType: z.enum(["VEG", "NON_VEG", "EGG", "VEGAN"]).optional(),
  isAvailable: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  isFeatured: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
});

const createMenuItemBodySchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).nullable().optional(),
  imageUrl: z.string().trim().url().nullable().optional(),
  foodType: z.enum(["VEG", "NON_VEG", "EGG", "VEGAN"]).optional(),
  basePricePaise: z.number().int().min(0).max(100000000),
  isAvailable: z.boolean().optional(),
  isFeatured: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  prepTimeMinutes: z.number().int().min(0).max(240).nullable().optional(),
});

const updateMenuItemBodySchema = createMenuItemBodySchema
  .partial()
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one field is required",
  });

const availabilityBodySchema = z.object({
  isAvailable: z.boolean(),
});

const createVariantBodySchema = z.object({
  groupName: z.string().trim().min(1).max(80).optional(),
  selectionType: z.enum(["SINGLE", "MULTIPLE"]).optional(),
  name: z.string().trim().min(1).max(100),
  priceDeltaPaise: z.number().int().min(-10000000).max(10000000).optional(),
  isDefault: z.boolean().optional(),
  isAvailable: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const updateVariantBodySchema = createVariantBodySchema
  .partial()
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one field is required",
  });

export function createMenuRouter(
  menuService: MenuService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/categories",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.listCategories(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.post(
    "/categories",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    validateRequest({ body: createCategoryBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.createCategory(
        req.tenant!,
        req.params.restaurantId!,
        req.body as z.infer<typeof createCategoryBodySchema>
      );
      res.status(201).json({ success: true, data });
    })
  );

  router.patch(
    "/categories/:categoryId",
    authMiddleware.requireAuth,
    validateRequest({ params: categoryParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    validateRequest({ body: updateCategoryBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.updateCategory(
        req.tenant!,
        req.params.restaurantId!,
        req.params.categoryId!,
        req.body as z.infer<typeof updateCategoryBodySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.delete(
    "/categories/:categoryId",
    authMiddleware.requireAuth,
    validateRequest({ params: categoryParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    asyncHandler(async (req: Request, res: Response) => {
      await menuService.deleteCategory(
        req.tenant!,
        req.params.restaurantId!,
        req.params.categoryId!
      );
      res.status(200).json({ success: true, data: { deleted: true } });
    })
  );

  router.get(
    "/menu-items",
    authMiddleware.requireAuth,
    validateRequest({
      params: restaurantParamsSchema,
      query: listMenuItemsQuerySchema,
    }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.listMenuItems(
        req.tenant!,
        req.params.restaurantId!,
        req.query as z.infer<typeof listMenuItemsQuerySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.post(
    "/menu-items",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    validateRequest({ body: createMenuItemBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.createMenuItem(
        req.tenant!,
        req.params.restaurantId!,
        req.body as z.infer<typeof createMenuItemBodySchema>
      );
      res.status(201).json({ success: true, data });
    })
  );

  router.get(
    "/menu-items/:menuItemId",
    authMiddleware.requireAuth,
    validateRequest({ params: menuItemParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.getMenuItem(
        req.tenant!,
        req.params.restaurantId!,
        req.params.menuItemId!
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.patch(
    "/menu-items/:menuItemId",
    authMiddleware.requireAuth,
    validateRequest({ params: menuItemParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    validateRequest({ body: updateMenuItemBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.updateMenuItem(
        req.tenant!,
        req.params.restaurantId!,
        req.params.menuItemId!,
        req.body as z.infer<typeof updateMenuItemBodySchema>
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

  router.delete(
    "/menu-items/:menuItemId",
    authMiddleware.requireAuth,
    validateRequest({ params: menuItemParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    asyncHandler(async (req: Request, res: Response) => {
      await menuService.deleteMenuItem(
        req.tenant!,
        req.params.restaurantId!,
        req.params.menuItemId!
      );
      res.status(200).json({ success: true, data: { deleted: true } });
    })
  );

  router.post(
    "/menu-items/:menuItemId/variants",
    authMiddleware.requireAuth,
    validateRequest({ params: menuItemParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    validateRequest({ body: createVariantBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.addVariant(
        req.tenant!,
        req.params.restaurantId!,
        req.params.menuItemId!,
        req.body as z.infer<typeof createVariantBodySchema>
      );
      res.status(201).json({ success: true, data });
    })
  );

  router.patch(
    "/menu-items/:menuItemId/variants/:variantId",
    authMiddleware.requireAuth,
    validateRequest({ params: variantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    validateRequest({ body: updateVariantBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const data = await menuService.updateVariant(
        req.tenant!,
        req.params.restaurantId!,
        req.params.menuItemId!,
        req.params.variantId!,
        req.body as z.infer<typeof updateVariantBodySchema>
      );
      res.status(200).json({ success: true, data });
    })
  );

  router.delete(
    "/menu-items/:menuItemId/variants/:variantId",
    authMiddleware.requireAuth,
    validateRequest({ params: variantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.MENU_WRITE),
    asyncHandler(async (req: Request, res: Response) => {
      await menuService.deleteVariant(
        req.tenant!,
        req.params.restaurantId!,
        req.params.menuItemId!,
        req.params.variantId!
      );
      res.status(200).json({ success: true, data: { deleted: true } });
    })
  );

  return router;
}
