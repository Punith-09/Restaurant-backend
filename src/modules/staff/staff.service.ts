import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../common/errors/app-error";
import { hashPassword } from "../auth/auth.crypto";
import type { AuthenticatedUser, TenantContext } from "../auth/auth.types";
import { assertPermission, assertTenantScope } from "../auth/tenant-guard";
import { PERMISSIONS, SYSTEM_ROLE_CODES } from "../rbac/rbac.constants";
import type { StaffRepository, StaffStatus } from "./staff.repository";

export interface AddStaffInput {
  email: string;
  fullName: string;
  phone?: string | null;
  password?: string;
  roleId?: string;
  roleCode?: string;
}

export interface UpdateStaffInput {
  roleId?: string;
  roleCode?: string;
  status?: StaffStatus;
}

export class StaffService {
  constructor(private readonly staffRepo: StaffRepository) {}

  async listStaff(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.STAFF_READ);
    return this.staffRepo.listByRestaurant(tenant.restaurantId);
  }

  async addStaff(
    tenant: TenantContext,
    actor: AuthenticatedUser,
    restaurantId: string,
    input: AddStaffInput
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.STAFF_WRITE);

    const role = await this.staffRepo.findRoleForRestaurant(
      tenant.restaurantId,
      { roleId: input.roleId, roleCode: input.roleCode }
    );
    if (!role) {
      throw new NotFoundError("Specified role was not found for this restaurant");
    }

    if (
      role.code === SYSTEM_ROLE_CODES.SUPER_ADMIN &&
      !actor.isPlatformAdmin
    ) {
      throw new ForbiddenError("Cannot assign SUPER_ADMIN role within a restaurant");
    }

    if (
      role.code === SYSTEM_ROLE_CODES.RESTAURANT_OWNER &&
      !actor.isPlatformAdmin &&
      tenant.roleCode !== SYSTEM_ROLE_CODES.RESTAURANT_OWNER
    ) {
      throw new ForbiddenError("Only a restaurant owner can assign another owner");
    }

    let user = await this.staffRepo.findUserByEmail(input.email);
    if (!user) {
      if (!input.password) {
        throw new BadRequestError(
          "Password is required when creating a new staff user"
        );
      }
      const passwordHash = await hashPassword(input.password);
      const created = await this.staffRepo.createUser({
        email: input.email,
        fullName: input.fullName,
        phone: input.phone ?? null,
        passwordHash,
      });
      user = {
        id: created.id,
        email: input.email.trim().toLowerCase(),
        fullName: input.fullName,
        phone: input.phone ?? null,
      };
    }

    const existingMembership = await this.staffRepo.findStaffByUserInRestaurant(
      tenant.restaurantId,
      user.id
    );
    if (existingMembership) {
      throw new ConflictError(
        "User is already assigned to this restaurant"
      );
    }

    const staffId = await this.staffRepo.createStaffMember({
      restaurantId: tenant.restaurantId,
      userId: user.id,
      roleId: role.id,
      status: "ACTIVE",
      invitedByUserId: actor.userId,
    });

    const createdStaff = await this.staffRepo.findStaffByIdInRestaurant(
      tenant.restaurantId,
      staffId
    );
    if (!createdStaff) {
      throw new Error("Created staff record could not be loaded");
    }

    return createdStaff;
  }

  async updateStaff(
    tenant: TenantContext,
    actor: AuthenticatedUser,
    restaurantId: string,
    staffId: string,
    input: UpdateStaffInput
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.STAFF_WRITE);

    const existing = await this.staffRepo.findStaffByIdInRestaurant(
      tenant.restaurantId,
      staffId
    );
    if (!existing) {
      throw new NotFoundError("Staff member not found in this restaurant");
    }

    let nextRoleId: string | undefined;
    let nextRoleCode = existing.roleCode;

    if (input.roleId || input.roleCode) {
      const targetRole = await this.staffRepo.findRoleForRestaurant(
        tenant.restaurantId,
        { roleId: input.roleId, roleCode: input.roleCode }
      );
      if (!targetRole) {
        throw new NotFoundError("Specified role was not found for this restaurant");
      }
      if (
        targetRole.code === SYSTEM_ROLE_CODES.SUPER_ADMIN &&
        !actor.isPlatformAdmin
      ) {
        throw new ForbiddenError("Cannot assign SUPER_ADMIN role");
      }
      if (
        targetRole.code === SYSTEM_ROLE_CODES.RESTAURANT_OWNER &&
        !actor.isPlatformAdmin &&
        tenant.roleCode !== SYSTEM_ROLE_CODES.RESTAURANT_OWNER
      ) {
        throw new ForbiddenError("Only a restaurant owner can promote to owner");
      }
      nextRoleId = targetRole.id;
      nextRoleCode = targetRole.code;
    }

    const nextStatus = input.status ?? existing.status;
    const isDemotingOrSuspendingOwner =
      existing.roleCode === SYSTEM_ROLE_CODES.RESTAURANT_OWNER &&
      existing.status === "ACTIVE" &&
      (nextRoleCode !== SYSTEM_ROLE_CODES.RESTAURANT_OWNER ||
        nextStatus !== "ACTIVE");

    if (isDemotingOrSuspendingOwner) {
      const activeOwners = await this.staffRepo.countActiveOwners(
        tenant.restaurantId
      );
      if (activeOwners <= 1) {
        throw new BadRequestError(
          "Restaurant must retain at least one active owner"
        );
      }
    }

    await this.staffRepo.updateStaffMember(tenant.restaurantId, staffId, {
      ...(nextRoleId ? { roleId: nextRoleId } : {}),
      ...(input.status ? { status: input.status } : {}),
    });

    return this.staffRepo.findStaffByIdInRestaurant(
      tenant.restaurantId,
      staffId
    );
  }

  async removeStaff(
    tenant: TenantContext,
    restaurantId: string,
    staffId: string
  ): Promise<void> {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.STAFF_WRITE);

    const existing = await this.staffRepo.findStaffByIdInRestaurant(
      tenant.restaurantId,
      staffId
    );
    if (!existing) {
      throw new NotFoundError("Staff member not found in this restaurant");
    }

    if (
      existing.roleCode === SYSTEM_ROLE_CODES.RESTAURANT_OWNER &&
      existing.status === "ACTIVE"
    ) {
      const activeOwners = await this.staffRepo.countActiveOwners(
        tenant.restaurantId
      );
      if (activeOwners <= 1) {
        throw new BadRequestError(
          "Cannot remove the last active owner from the restaurant"
        );
      }
    }

    await this.staffRepo.deleteStaffMember(tenant.restaurantId, staffId);
  }
}
