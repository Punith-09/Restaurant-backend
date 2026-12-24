import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../common/errors/app-error";
import type { AuthenticatedUser, TenantContext } from "../auth/auth.types";
import { assertPermission, assertTenantScope } from "../auth/tenant-guard";
import { PERMISSIONS, SYSTEM_ROLE_CODES } from "./rbac.constants";
import type { RbacRepository } from "./rbac.repository";

const RESERVED_ROLE_CODES = new Set<string>(Object.values(SYSTEM_ROLE_CODES));
const PLATFORM_ONLY_PERMISSIONS = new Set<string>([
  PERMISSIONS.RESTAURANTS_CREATE,
]);

export class RbacService {
  constructor(private readonly rbacRepo: RbacRepository) {}

  async listAllPermissions() {
    return this.rbacRepo.listAllPermissions();
  }

  async listSystemRoles(actor: AuthenticatedUser) {
    return this.rbacRepo.listRoles({
      includeSuperAdmin: actor.isPlatformAdmin,
    });
  }

  async listTenantRoles(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ROLES_READ);

    return this.rbacRepo.listRoles({
      restaurantId: tenant.restaurantId,
      includeSuperAdmin: tenant.isPlatformAdmin,
    });
  }

  private async resolveValidatedPermissionIds(
    permissionCodes: string[]
  ): Promise<string[]> {
    const uniqueCodes = Array.from(new Set(permissionCodes));
    for (const code of uniqueCodes) {
      if (PLATFORM_ONLY_PERMISSIONS.has(code)) {
        throw new ForbiddenError(
          `Permission '${code}' cannot be assigned to a restaurant role`
        );
      }
    }

    const found = await this.rbacRepo.findPermissionsByCodes(uniqueCodes);
    if (found.length !== uniqueCodes.length) {
      const foundSet = new Set(found.map((p) => p.code));
      const missing = uniqueCodes.filter((c) => !foundSet.has(c));
      throw new BadRequestError(
        `Unknown permission code(s): ${missing.join(", ")}`
      );
    }

    return found.map((p) => p.id);
  }

  async createTenantRole(
    tenant: TenantContext,
    restaurantId: string,
    input: {
      code: string;
      name: string;
      description?: string | null;
      permissionCodes: string[];
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ROLES_WRITE);

    const normalizedCode = input.code.trim().toUpperCase();
    if (RESERVED_ROLE_CODES.has(normalizedCode)) {
      throw new ConflictError("Cannot reuse a reserved system role code");
    }

    const existing = await this.rbacRepo.findRoleByCodeInRestaurant(
      tenant.restaurantId,
      normalizedCode
    );
    if (existing) {
      throw new ConflictError(
        `Role code '${normalizedCode}' already exists for this restaurant`
      );
    }

    const permissionIds = await this.resolveValidatedPermissionIds(
      input.permissionCodes
    );

    return this.rbacRepo.createTenantRole({
      restaurantId: tenant.restaurantId,
      code: normalizedCode,
      name: input.name.trim(),
      description: input.description ?? null,
      permissionIds,
    });
  }

  async updateTenantRolePermissions(
    tenant: TenantContext,
    restaurantId: string,
    roleId: string,
    permissionCodes: string[]
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ROLES_WRITE);

    const role = await this.rbacRepo.findRoleByIdInRestaurant(
      tenant.restaurantId,
      roleId
    );
    if (!role || role.isSystem) {
      throw new NotFoundError("Custom restaurant role not found");
    }

    const permissionIds =
      await this.resolveValidatedPermissionIds(permissionCodes);
    await this.rbacRepo.replaceRolePermissions(role.id, permissionIds);

    return this.rbacRepo.findRoleByIdInRestaurant(tenant.restaurantId, role.id);
  }
}
