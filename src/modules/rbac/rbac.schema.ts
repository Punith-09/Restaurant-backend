import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { timestamps, uuidPrimaryKey } from "../../db/schema/columns";
import { restaurants } from "../restaurants/restaurants.schema";

export const roles = pgTable(
  "roles",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, {
      onDelete: "cascade",
    }),
    code: varchar("code", { length: 64 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    description: text("description"),
    isSystem: boolean("is_system").default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_roles_tenant_code").on(table.restaurantId, table.code),
    uniqueIndex("uq_roles_system_code")
      .on(table.code)
      .where(sql`${table.restaurantId} IS NULL`),
    index("idx_roles_restaurant_id").on(table.restaurantId),
  ]
);

export const permissions = pgTable(
  "permissions",
  {
    ...uuidPrimaryKey,
    code: varchar("code", { length: 100 }).notNull(),
    module: varchar("module", { length: 50 }).notNull(),
    description: text("description"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_permissions_code").on(table.code),
    index("idx_permissions_module").on(table.module),
  ]
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionId: uuid("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.roleId, table.permissionId] }),
    index("idx_role_permissions_permission_id").on(table.permissionId),
  ]
);
