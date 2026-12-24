import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../../db";
import { permissions, rolePermissions, roles } from "./rbac.schema";

export interface PermissionRecord {
  id: string;
  code: string;
  module: string;
  description: string | null;
}

export interface RoleWithPermissions {
  id: string;
  restaurantId: string | null;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
}

export interface RbacRepository {
  listAllPermissions(): Promise<PermissionRecord[]>;
  findPermissionsByCodes(codes: string[]): Promise<PermissionRecord[]>;
  listRoles(options: {
    restaurantId?: string;
    includeSuperAdmin: boolean;
  }): Promise<RoleWithPermissions[]>;
  findRoleByIdInRestaurant(
    restaurantId: string,
    roleId: string
  ): Promise<RoleWithPermissions | null>;
  findRoleByCodeInRestaurant(
    restaurantId: string,
    code: string
  ): Promise<RoleWithPermissions | null>;
  createTenantRole(input: {
    restaurantId: string;
    code: string;
    name: string;
    description?: string | null;
    permissionIds: string[];
  }): Promise<RoleWithPermissions>;
  replaceRolePermissions(
    roleId: string,
    permissionIds: string[]
  ): Promise<void>;
}

export class DrizzleRbacRepository implements RbacRepository {
  constructor(private readonly db: Database) {}

  async listAllPermissions(): Promise<PermissionRecord[]> {
    return this.db
      .select({
        id: permissions.id,
        code: permissions.code,
        module: permissions.module,
        description: permissions.description,
      })
      .from(permissions)
      .orderBy(asc(permissions.module), asc(permissions.code));
  }

  async findPermissionsByCodes(codes: string[]): Promise<PermissionRecord[]> {
    if (codes.length === 0) {
      return [];
    }
    return this.db
      .select({
        id: permissions.id,
        code: permissions.code,
        module: permissions.module,
        description: permissions.description,
      })
      .from(permissions)
      .where(inArray(permissions.code, codes));
  }

  private async hydrateRoles(
    roleRows: Array<{
      id: string;
      restaurantId: string | null;
      code: string;
      name: string;
      description: string | null;
      isSystem: boolean;
    }>
  ): Promise<RoleWithPermissions[]> {
    if (roleRows.length === 0) {
      return [];
    }

    const roleIds = roleRows.map((r) => r.id);
    const permRows = await this.db
      .select({
        roleId: rolePermissions.roleId,
        code: permissions.code,
      })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(inArray(rolePermissions.roleId, roleIds));

    const permsByRole = new Map<string, string[]>();
    for (const row of permRows) {
      const list = permsByRole.get(row.roleId) ?? [];
      list.push(row.code);
      permsByRole.set(row.roleId, list);
    }

    return roleRows.map((role) => ({
      ...role,
      permissions: (permsByRole.get(role.id) ?? []).sort(),
    }));
  }

  async listRoles(options: {
    restaurantId?: string;
    includeSuperAdmin: boolean;
  }): Promise<RoleWithPermissions[]> {
    const scopeFilter = options.restaurantId
      ? or(
          isNull(roles.restaurantId),
          eq(roles.restaurantId, options.restaurantId)
        )
      : isNull(roles.restaurantId);

    const rows = await this.db
      .select()
      .from(roles)
      .where(scopeFilter)
      .orderBy(asc(roles.isSystem), asc(roles.name));

    const filtered = options.includeSuperAdmin
      ? rows
      : rows.filter((r) => r.code !== "SUPER_ADMIN");

    return this.hydrateRoles(filtered);
  }

  async findRoleByIdInRestaurant(
    restaurantId: string,
    roleId: string
  ): Promise<RoleWithPermissions | null> {
    const [row] = await this.db
      .select()
      .from(roles)
      .where(and(eq(roles.id, roleId), eq(roles.restaurantId, restaurantId)))
      .limit(1);

    if (!row) {
      return null;
    }

    const hydrated = await this.hydrateRoles([row]);
    return hydrated[0] ?? null;
  }

  async findRoleByCodeInRestaurant(
    restaurantId: string,
    code: string
  ): Promise<RoleWithPermissions | null> {
    const [row] = await this.db
      .select()
      .from(roles)
      .where(
        and(
          eq(roles.code, code),
          or(isNull(roles.restaurantId), eq(roles.restaurantId, restaurantId))
        )
      )
      .limit(1);

    if (!row) {
      return null;
    }

    const hydrated = await this.hydrateRoles([row]);
    return hydrated[0] ?? null;
  }

  async createTenantRole(input: {
    restaurantId: string;
    code: string;
    name: string;
    description?: string | null;
    permissionIds: string[];
  }): Promise<RoleWithPermissions> {
    const roleRow = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(roles)
        .values({
          restaurantId: input.restaurantId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          isSystem: false,
        })
        .returning();

      if (!inserted) {
        throw new Error("Failed to create role");
      }

      if (input.permissionIds.length > 0) {
        await tx.insert(rolePermissions).values(
          input.permissionIds.map((permissionId) => ({
            roleId: inserted.id,
            permissionId,
          }))
        );
      }

      return inserted;
    });

    const hydrated = await this.hydrateRoles([roleRow]);
    const result = hydrated[0];
    if (!result) {
      throw new Error("Failed to hydrate created role");
    }
    return result;
  }

  async replaceRolePermissions(
    roleId: string,
    permissionIds: string[]
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(rolePermissions)
        .where(eq(rolePermissions.roleId, roleId));
      if (permissionIds.length > 0) {
        await tx.insert(rolePermissions).values(
          permissionIds.map((permissionId) => ({
            roleId,
            permissionId,
          }))
        );
      }
    });
  }
}
