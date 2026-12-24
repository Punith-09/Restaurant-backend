import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateRequest } from "../../common/middleware/validate";
import { asyncHandler } from "../../common/utils/async-handler";
import {
  AUTH_COOKIES,
  clearAuthCookies,
  setAuthCookies,
  verifyAccessToken,
  verifyRefreshToken,
} from "./auth.crypto";
import type { AuthMiddleware } from "./auth.middleware";
import type { AuthService } from "./auth.service";

const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must not exceed 128 characters");

const loginBodySchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1, "Password is required").max(128),
  restaurantSlug: z.string().trim().min(1).max(120).optional(),
});

const forgotPasswordBodySchema = z.object({
  email: z.string().trim().email().max(255),
});

const resetPasswordBodySchema = z.object({
  token: z.string().trim().min(16, "Reset token is invalid"),
  newPassword: passwordSchema,
});

const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, "Current password is required").max(128),
  newPassword: passwordSchema,
});

export function createAuthRouter(
  authService: AuthService,
  authMiddleware: AuthMiddleware
): Router {
  const router = Router();

  router.post(
    "/login",
    validateRequest({ body: loginBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { email, password, restaurantSlug } = req.body as z.infer<
        typeof loginBodySchema
      >;

      const result = await authService.login({
        email,
        password,
        restaurantSlug,
        userAgent: req.get("user-agent") ?? null,
        ipAddress: req.ip ?? null,
      });

      setAuthCookies(res, result.tokens);

      res.status(200).json({
        success: true,
        data: {
          user: result.user,
          memberships: result.memberships,
          session: result.session,
        },
      });
    })
  );

  router.post(
    "/refresh",
    asyncHandler(async (req: Request, res: Response) => {
      const refreshToken = req.cookies?.[AUTH_COOKIES.REFRESH_TOKEN] as
        | string
        | undefined;

      try {
        const result = await authService.refresh(refreshToken);
        setAuthCookies(res, result.tokens);

        res.status(200).json({
          success: true,
          data: {
            user: result.user,
            memberships: result.memberships,
            session: result.session,
          },
        });
      } catch (err) {
        clearAuthCookies(res);
        throw err;
      }
    })
  );

  router.post(
    "/logout",
    asyncHandler(async (req: Request, res: Response) => {
      let sessionId: string | undefined;

      const accessCookie = req.cookies?.[AUTH_COOKIES.ACCESS_TOKEN];
      if (typeof accessCookie === "string") {
        sessionId = verifyAccessToken(accessCookie)?.sid;
      } else if (req.headers.authorization?.startsWith("Bearer ")) {
        sessionId = verifyAccessToken(req.headers.authorization.slice(7).trim())
          ?.sid;
      }

      if (!sessionId) {
        const refreshCookie = req.cookies?.[AUTH_COOKIES.REFRESH_TOKEN];
        if (typeof refreshCookie === "string") {
          sessionId = verifyRefreshToken(refreshCookie)?.sid;
        }
      }

      await authService.logout(sessionId);
      clearAuthCookies(res);

      res.status(200).json({
        success: true,
        data: { loggedOut: true },
      });
    })
  );

  router.post(
    "/logout-all",
    authMiddleware.requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      await authService.logoutAll(req.auth!.userId);
      clearAuthCookies(res);

      res.status(200).json({
        success: true,
        data: { loggedOutAll: true },
      });
    })
  );

  router.post(
    "/forgot-password",
    validateRequest({ body: forgotPasswordBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { email } = req.body as z.infer<typeof forgotPasswordBodySchema>;
      await authService.requestPasswordReset({
        email,
        ipAddress: req.ip ?? null,
      });

      res.status(200).json({
        success: true,
        data: {
          message:
            "If an active account matches that email, password reset instructions have been issued.",
        },
      });
    })
  );

  router.post(
    "/reset-password",
    validateRequest({ body: resetPasswordBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { token, newPassword } = req.body as z.infer<
        typeof resetPasswordBodySchema
      >;
      await authService.resetPassword({ token, newPassword });
      clearAuthCookies(res);

      res.status(200).json({
        success: true,
        data: { passwordReset: true },
      });
    })
  );

  router.post(
    "/change-password",
    authMiddleware.requireAuth,
    validateRequest({ body: changePasswordBodySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const { currentPassword, newPassword } = req.body as z.infer<
        typeof changePasswordBodySchema
      >;

      await authService.changePassword({
        auth: req.auth!,
        currentPassword,
        newPassword,
      });

      res.status(200).json({
        success: true,
        data: { passwordChanged: true },
      });
    })
  );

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
