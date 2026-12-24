import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import { PERMISSIONS } from "./rbac.constants";
import type { RbacService } from "./rbac.service";

const restaurantParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
});

const roleParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  roleId: z.string().uuid("Invalid role ID"),
});

const createRoleBodySchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9_]+$/, "Role code must be alphanumeric with underscores"),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  permissionCodes: z.array(z.string().trim().min(1)).min(1),
});

const updateRolePermissionsBodySchema = z.object({
  permissionCodes: z.array(z.string().trim().min(1)).min(1),
});

export function createGlobalRbacRouter(
  rbacService: RbacService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router();

  router.get(
    "/permissions",
    authMiddleware.requireAuth,
    asyncHandler(async (_req: Request, res: Response) => {
      const items = await rbacService.listAllPermissions();
      res.status(200).json({
        success: true,
        data: items,
      });
    })
  );

  router.get(
    "/roles",
    authMiddleware.requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const items = await rbacService.listSystemRoles(req.auth!);
      res.status(200).json({
        success: true,
        data: items,
      });
    })
  );

  return router;
}

export function createTenantRbacRouter(
  rbacService: RbacService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ROLES_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const items = await rbacService.listTenantRoles(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({
        success: true,
        data: items,
      });
    })
  );

  router.post(
    "/",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ROLES_WRITE),
    validateRequest({ body: createRoleBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const created = await rbacService.createTenantRole(
        req.tenant!,
        req.params.restaurantId!,
        req.body as z.infer<typeof createRoleBodySchema>
      );
      res.status(201).json({
        success: true,
        data: created,
      });
    })
  );

  router.patch(
    "/:roleId/permissions",
    authMiddleware.requireAuth,
    validateRequest({ params: roleParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.ROLES_WRITE),
    validateRequest({ body: updateRolePermissionsBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { permissionCodes } = req.body as z.infer<
        typeof updateRolePermissionsBodySchema
      >;
      const updated = await rbacService.updateTenantRolePermissions(
        req.tenant!,
        req.params.restaurantId!,
        req.params.roleId!,
        permissionCodes
      );
      res.status(200).json({
        success: true,
        data: updated,
      });
    })
  );

  return router;
}
