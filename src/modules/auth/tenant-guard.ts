import { ForbiddenError } from "../../common/errors/app-error";
import type { TenantContext } from "./auth.types";

/**
 * Service-level tenant assertion to ensure no resource belonging to another
 * restaurant is ever read or mutated by a tenant-scoped operation.
 */
export function assertTenantScope(
  tenant: TenantContext,
  resourceRestaurantId: string
): void {
  if (tenant.restaurantId !== resourceRestaurantId) {
    throw new ForbiddenError(
      "Cross-tenant resource access is prohibited"
    );
  }
}

export function assertPermission(
  tenant: TenantContext,
  permission: string
): void {
  if (tenant.isPlatformAdmin) {
    return;
  }
  if (!tenant.permissions.has(permission)) {
    throw new ForbiddenError("Insufficient permissions for this action");
  }
}
