import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { softDelete, timestamps, uuidPrimaryKey } from "../../db/schema/columns";

export const users = pgTable(
  "users",
  {
    ...uuidPrimaryKey,
    email: varchar("email", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 20 }),
    fullName: varchar("full_name", { length: 120 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    isEmailVerified: boolean("is_email_verified").default(false).notNull(),
    isPlatformAdmin: boolean("is_platform_admin").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    ...timestamps,
    ...softDelete,
  },
  (table) => [
    uniqueIndex("uq_users_email").on(table.email),
    index("idx_users_phone").on(table.phone),
    index("idx_users_is_active").on(table.isActive),
  ]
);
