import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../../db";
import {
  PERMISSION_DEFINITIONS,
  SYSTEM_ROLE_DEFINITIONS,
} from "./rbac.constants";
import { permissions, rolePermissions, roles } from "./rbac.schema";

export async function seedRbac(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    const permissionIdByCode = new Map<string, string>();

    for (const def of PERMISSION_DEFINITIONS) {
      const [existing] = await tx
        .select({ id: permissions.id })
        .from(permissions)
        .where(eq(permissions.code, def.code))
        .limit(1);

      if (existing) {
        await tx
          .update(permissions)
          .set({ module: def.module, description: def.description })
          .where(eq(permissions.id, existing.id));
        permissionIdByCode.set(def.code, existing.id);
      } else {
        const [inserted] = await tx
          .insert(permissions)
          .values({
            code: def.code,
            module: def.module,
            description: def.description,
          })
          .returning({ id: permissions.id });
        if (inserted) {
          permissionIdByCode.set(def.code, inserted.id);
        }
      }
    }

    for (const roleDef of SYSTEM_ROLE_DEFINITIONS) {
      const [existingRole] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(isNull(roles.restaurantId), eq(roles.code, roleDef.code)))
        .limit(1);

      let roleId: string;
      if (existingRole) {
        await tx
          .update(roles)
          .set({
            name: roleDef.name,
            description: roleDef.description,
            isSystem: true,
          })
          .where(eq(roles.id, existingRole.id));
        roleId = existingRole.id;
      } else {
        const [insertedRole] = await tx
          .insert(roles)
          .values({
            restaurantId: null,
            code: roleDef.code,
            name: roleDef.name,
            description: roleDef.description,
            isSystem: true,
          })
          .returning({ id: roles.id });
        if (!insertedRole) {
          throw new Error(`Failed to insert system role ${roleDef.code}`);
        }
        roleId = insertedRole.id;
      }

      const targetPermissionIds = roleDef.permissions
        .map((code) => permissionIdByCode.get(code))
        .filter((id): id is string => Boolean(id));

      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      if (targetPermissionIds.length > 0) {
        await tx.insert(rolePermissions).values(
          targetPermissionIds.map((permissionId) => ({
            roleId,
            permissionId,
          }))
        );
      }
    }
  });
}
