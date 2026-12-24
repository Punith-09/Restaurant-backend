import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type { StaffService } from "./staff.service";

const restaurantParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
});

const staffParamsSchema = z.object({
  restaurantId: z.string().uuid("Invalid restaurant ID"),
  staffId: z.string().uuid("Invalid staff ID"),
});

const addStaffBodySchema = z
  .object({
    email: z.string().trim().email().max(255),
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(20).nullable().optional(),
    password: z.string().min(8).max(128).optional(),
    roleId: z.string().uuid().optional(),
    roleCode: z.string().trim().min(2).max(64).optional(),
  })
  .refine((data) => Boolean(data.roleId || data.roleCode), {
    message: "Either roleId or roleCode must be provided",
  });

const updateStaffBodySchema = z
  .object({
    roleId: z.string().uuid().optional(),
    roleCode: z.string().trim().min(2).max(64).optional(),
    status: z.enum(["ACTIVE", "INVITED", "SUSPENDED"]).optional(),
  })
  .refine(
    (data) => Boolean(data.roleId || data.roleCode || data.status),
    { message: "At least one field (roleId, roleCode, or status) is required" }
  );

export function createStaffRouter(
  staffService: StaffService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.STAFF_READ),
    asyncHandler(async (req: Request, res: Response) => {
      const staff = await staffService.listStaff(
        req.tenant!,
        req.params.restaurantId!
      );
      res.status(200).json({
        success: true,
        data: staff,
      });
    })
  );

  router.post(
    "/",
    authMiddleware.requireAuth,
    validateRequest({ params: restaurantParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.STAFF_WRITE),
    validateRequest({ body: addStaffBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const created = await staffService.addStaff(
        req.tenant!,
        req.auth!,
        req.params.restaurantId!,
        req.body as z.infer<typeof addStaffBodySchema>
      );
      res.status(201).json({
        success: true,
        data: created,
      });
    })
  );

  router.patch(
    "/:staffId",
    authMiddleware.requireAuth,
    validateRequest({ params: staffParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.STAFF_WRITE),
    validateRequest({ body: updateStaffBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const updated = await staffService.updateStaff(
        req.tenant!,
        req.auth!,
        req.params.restaurantId!,
        req.params.staffId!,
        req.body as z.infer<typeof updateStaffBodySchema>
      );
      res.status(200).json({
        success: true,
        data: updated,
      });
    })
  );

  router.delete(
    "/:staffId",
    authMiddleware.requireAuth,
    validateRequest({ params: staffParamsSchema }),
    authMiddleware.requireRestaurantAccess,
    authMiddleware.requirePermissions(PERMISSIONS.STAFF_WRITE),
    asyncHandler(async (req: Request, res: Response) => {
      await staffService.removeStaff(
        req.tenant!,
        req.params.restaurantId!,
        req.params.staffId!
      );
      res.status(200).json({
        success: true,
        data: { removed: true },
      });
    })
  );

  return router;
}
