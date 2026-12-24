import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../../common/errors/app-error";
import { asyncHandler } from "../../common/utils/async-handler";
import { PERMISSIONS, SYSTEM_ROLE_CODES } from "../rbac/rbac.constants";
import { AUTH_COOKIES, verifyAccessToken } from "./auth.crypto";
import type { AuthRepository } from "./auth.repository";
import type { AuthenticatedUser, TenantContext } from "./auth.types";

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthenticatedUser;
    tenant?: TenantContext;
  }
}

const uuidSchema = z.string().uuid();

function extractAccessToken(req: Request): string | null {
  const cookieToken = req.cookies?.[AUTH_COOKIES.ACCESS_TOKEN];
  if (typeof cookieToken === "string" && cookieToken.trim().length > 0) {
    return cookieToken.trim();
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }

  return null;
}

function readOptionalParamString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

export function createAuthMiddleware(authRepo: AuthRepository) {
  const requireAuth = asyncHandler(
    async (req: Request, _res: Response, next: NextFunction) => {
      const token = extractAccessToken(req);
      if (!token) {
        throw new UnauthorizedError("Authentication required");
      }

      const claims = verifyAccessToken(token);
      if (!claims) {
        throw new UnauthorizedError("Invalid or expired session");
      }

      const sessionContext = await authRepo.findActiveSessionContext(
        claims.sid,
        claims.sub
      );

      if (!sessionContext) {
        throw new UnauthorizedError("Session is invalid or expired");
      }

      req.auth = {
        userId: sessionContext.user.id,
        email: sessionContext.user.email,
        fullName: sessionContext.user.fullName,
        isPlatformAdmin: sessionContext.user.isPlatformAdmin,
        sessionId: sessionContext.session.id,
      };

      next();
    }
  );

  const requirePlatformAdmin = (
    req: Request,
    _res: Response,
    next: NextFunction
  ): void => {
    if (!req.auth) {
      next(new UnauthorizedError("Authentication required"));
      return;
    }
    if (!req.auth.isPlatformAdmin) {
      next(new ForbiddenError("Super admin privileges required"));
      return;
    }
    next();
  };

  /**
   * Resolves and validates restaurant tenant membership from `:restaurantId` (or
   * `X-Restaurant-Id` when no route param is used). Explicitly rejects attempts to
   * spoof or override restaurant identity via headers, query strings, or body fields.
   */
  const requireRestaurantAccess = asyncHandler(
    async (req: Request, _res: Response, next: NextFunction) => {
      if (!req.auth) {
        throw new UnauthorizedError("Authentication required");
      }

      const paramRestaurantId = readOptionalParamString(req.params.restaurantId);
      const headerRestaurantId = readOptionalParamString(
        req.header("x-restaurant-id")
      );
      const queryRestaurantId = readOptionalParamString(req.query?.restaurantId);
      const bodyRestaurantId =
        req.body && typeof req.body === "object"
          ? readOptionalParamString(
              (req.body as Record<string, unknown>).restaurantId
            )
          : undefined;

      const resolvedRestaurantId = paramRestaurantId ?? headerRestaurantId;
      if (!resolvedRestaurantId) {
        throw new BadRequestError("Restaurant identifier is required");
      }

      if (!uuidSchema.safeParse(resolvedRestaurantId).success) {
        throw new BadRequestError("Invalid restaurant identifier");
      }

      const candidateOverrides = [
        headerRestaurantId,
        queryRestaurantId,
        bodyRestaurantId,
      ].filter((val): val is string => Boolean(val));

      for (const candidate of candidateOverrides) {
        if (candidate !== resolvedRestaurantId) {
          throw new ForbiddenError(
            "Cannot change or override restaurant identity through request parameters"
          );
        }
      }

      if (req.auth.isPlatformAdmin) {
        const restaurant =
          await authRepo.findActiveRestaurantById(resolvedRestaurantId);
        if (!restaurant) {
          throw new NotFoundError("Restaurant not found");
        }

        req.tenant = {
          restaurantId: restaurant.id,
          staffId: null,
          roleId: null,
          roleCode: SYSTEM_ROLE_CODES.SUPER_ADMIN,
          isPlatformAdmin: true,
          permissions: new Set(Object.values(PERMISSIONS)),
        };
        next();
        return;
      }

      const membership = await authRepo.findTenantMembership(
        req.auth.userId,
        resolvedRestaurantId
      );

      if (!membership) {
        throw new ForbiddenError(
          "You do not have access to this restaurant"
        );
      }

      req.tenant = {
        restaurantId: membership.restaurantId,
        staffId: membership.staffId,
        roleId: membership.roleId,
        roleCode: membership.roleCode,
        isPlatformAdmin: false,
        permissions: new Set(membership.permissions),
      };

      next();
    }
  );

  const requirePermissions = (...requiredPermissions: string[]) => {
    return (req: Request, _res: Response, next: NextFunction): void => {
      if (!req.auth) {
        next(new UnauthorizedError("Authentication required"));
        return;
      }
      if (!req.tenant) {
        next(new ForbiddenError("Restaurant tenant context is required"));
        return;
      }

      if (req.tenant.isPlatformAdmin) {
        next();
        return;
      }

      const hasAll = requiredPermissions.every((perm) =>
        req.tenant!.permissions.has(perm)
      );
      if (!hasAll) {
        next(new ForbiddenError("Insufficient permissions for this action"));
        return;
      }

      next();
    };
  };

  const requireRoles = (...allowedRoles: string[]) => {
    return (req: Request, _res: Response, next: NextFunction): void => {
      if (!req.auth) {
        next(new UnauthorizedError("Authentication required"));
        return;
      }
      if (!req.tenant) {
        next(new ForbiddenError("Restaurant tenant context is required"));
        return;
      }

      if (
        req.tenant.isPlatformAdmin ||
        allowedRoles.includes(req.tenant.roleCode)
      ) {
        next();
        return;
      }

      next(new ForbiddenError("Your role is not permitted to perform this action"));
    };
  };

  return {
    requireAuth,
    requirePlatformAdmin,
    requireRestaurantAccess,
    requirePermissions,
    requireRoles,
  };
}

export type AuthMiddleware = ReturnType<typeof createAuthMiddleware>;
