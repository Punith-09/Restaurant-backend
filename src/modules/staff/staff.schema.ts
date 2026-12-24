import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps, uuidPrimaryKey } from "../../db/schema/columns";
import { staffStatusEnum } from "../../db/schema/enums";
import { roles } from "../rbac/rbac.schema";
import { restaurants } from "../restaurants/restaurants.schema";
import { users } from "../users/users.schema";

export const restaurantStaff = pgTable(
  "restaurant_staff",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    status: staffStatusEnum("status").default("ACTIVE").notNull(),
    invitedByUserId: uuid("invited_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_restaurant_staff_restaurant_user").on(
      table.restaurantId,
      table.userId
    ),
    index("idx_restaurant_staff_restaurant_status").on(
      table.restaurantId,
      table.status
    ),
    index("idx_restaurant_staff_user_id").on(table.userId),
    index("idx_restaurant_staff_role_id").on(table.roleId),
  ]
);
