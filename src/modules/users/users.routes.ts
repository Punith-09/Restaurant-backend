import { Router, type Request, type Response } from "express";
import { asyncHandler } from "../../common/utils/async-handler";
import type { AuthMiddleware } from "../auth/auth.middleware";
import type { AuthService } from "../auth/auth.service";

export function createUsersRouter(
  authService: AuthService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router();

  router.get(
    "/me",
    authMiddleware.requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const profile = await authService.getCurrentUser(req.auth!);
      res.status(200).json({
        success: true,
        data: profile,
      });
    })
  );

  return router;
}
