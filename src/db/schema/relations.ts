import { relations } from "drizzle-orm";
import {
  passwordResetTokens,
  userSessions,
} from "../../modules/auth/auth.schema";
import {
  categories,
  menuItems,
  menuItemVariants,
} from "../../modules/menu/menu.schema";
import {
  dailyTokenCounters,
  orderItems,
  orders,
  orderStatusHistory,
} from "../../modules/orders/orders.schema";
import {
  payments,
  paymentTransactions,
} from "../../modules/payments/payments.schema";
import { outboxEvents } from "../../realtime/outbox.schema";
import {
  permissions,
  rolePermissions,
  roles,
} from "../../modules/rbac/rbac.schema";
import {
  restaurantOperatingHours,
  restaurants,
  restaurantSettings,
} from "../../modules/restaurants/restaurants.schema";
import { restaurantStaff } from "../../modules/staff/staff.schema";
import { users } from "../../modules/users/users.schema";

export const restaurantsRelations = relations(restaurants, ({ one, many }) => ({
  settings: one(restaurantSettings, {
    fields: [restaurants.id],
    references: [restaurantSettings.restaurantId],
  }),
  operatingHours: many(restaurantOperatingHours),
  staffMembers: many(restaurantStaff),
  roles: many(roles),
  categories: many(categories),
  menuItems: many(menuItems),
  dailyTokenCounters: many(dailyTokenCounters),
  orders: many(orders),
  payments: many(payments),
  outboxEvents: many(outboxEvents),
}));

export const restaurantSettingsRelations = relations(
  restaurantSettings,
  ({ one }) => ({
    restaurant: one(restaurants, {
      fields: [restaurantSettings.restaurantId],
      references: [restaurants.id],
    }),
  })
);

export const restaurantOperatingHoursRelations = relations(
  restaurantOperatingHours,
  ({ one }) => ({
    restaurant: one(restaurants, {
      fields: [restaurantOperatingHours.restaurantId],
      references: [restaurants.id],
    }),
  })
);

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(userSessions),
  passwordResetTokens: many(passwordResetTokens),
  staffMemberships: many(restaurantStaff, { relationName: "staffUser" }),
  invitedStaffMembers: many(restaurantStaff, { relationName: "invitedByUser" }),
  statusChanges: many(orderStatusHistory),
  verifiedPayments: many(payments),
  performedPaymentTransactions: many(paymentTransactions),
}));

export const userSessionsRelations = relations(userSessions, ({ one }) => ({
  user: one(users, {
    fields: [userSessions.userId],
    references: [users.id],
  }),
}));

export const passwordResetTokensRelations = relations(
  passwordResetTokens,
  ({ one }) => ({
    user: one(users, {
      fields: [passwordResetTokens.userId],
      references: [users.id],
    }),
  })
);

export const rolesRelations = relations(roles, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [roles.restaurantId],
    references: [restaurants.id],
  }),
  rolePermissions: many(rolePermissions),
  staffMembers: many(restaurantStaff),
}));

export const permissionsRelations = relations(permissions, ({ many }) => ({
  rolePermissions: many(rolePermissions),
}));

export const rolePermissionsRelations = relations(
  rolePermissions,
  ({ one }) => ({
    role: one(roles, {
      fields: [rolePermissions.roleId],
      references: [roles.id],
    }),
    permission: one(permissions, {
      fields: [rolePermissions.permissionId],
      references: [permissions.id],
    }),
  })
);

export const restaurantStaffRelations = relations(
  restaurantStaff,
  ({ one }) => ({
    restaurant: one(restaurants, {
      fields: [restaurantStaff.restaurantId],
      references: [restaurants.id],
    }),
    user: one(users, {
      fields: [restaurantStaff.userId],
      references: [users.id],
      relationName: "staffUser",
    }),
    role: one(roles, {
      fields: [restaurantStaff.roleId],
      references: [roles.id],
    }),
    invitedByUser: one(users, {
      fields: [restaurantStaff.invitedByUserId],
      references: [users.id],
      relationName: "invitedByUser",
    }),
  })
);

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [categories.restaurantId],
    references: [restaurants.id],
  }),
  menuItems: many(menuItems),
}));

export const menuItemsRelations = relations(menuItems, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [menuItems.restaurantId],
    references: [restaurants.id],
  }),
  category: one(categories, {
    fields: [menuItems.categoryId],
    references: [categories.id],
  }),
  variants: many(menuItemVariants),
  orderItems: many(orderItems),
}));

export const menuItemVariantsRelations = relations(
  menuItemVariants,
  ({ one, many }) => ({
    restaurant: one(restaurants, {
      fields: [menuItemVariants.restaurantId],
      references: [restaurants.id],
    }),
    menuItem: one(menuItems, {
      fields: [menuItemVariants.menuItemId],
      references: [menuItems.id],
    }),
    orderItems: many(orderItems),
  })
);

export const dailyTokenCountersRelations = relations(
  dailyTokenCounters,
  ({ one }) => ({
    restaurant: one(restaurants, {
      fields: [dailyTokenCounters.restaurantId],
      references: [restaurants.id],
    }),
  })
);

export const ordersRelations = relations(orders, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [orders.restaurantId],
    references: [restaurants.id],
  }),
  items: many(orderItems),
  statusHistory: many(orderStatusHistory),
  payments: many(payments),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [orderItems.restaurantId],
    references: [restaurants.id],
  }),
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
  menuItem: one(menuItems, {
    fields: [orderItems.menuItemId],
    references: [menuItems.id],
  }),
  menuItemVariant: one(menuItemVariants, {
    fields: [orderItems.menuItemVariantId],
    references: [menuItemVariants.id],
  }),
}));

export const orderStatusHistoryRelations = relations(
  orderStatusHistory,
  ({ one }) => ({
    restaurant: one(restaurants, {
      fields: [orderStatusHistory.restaurantId],
      references: [restaurants.id],
    }),
    order: one(orders, {
      fields: [orderStatusHistory.orderId],
      references: [orders.id],
    }),
    changedByUser: one(users, {
      fields: [orderStatusHistory.changedByUserId],
      references: [users.id],
    }),
  })
);

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [payments.restaurantId],
    references: [restaurants.id],
  }),
  order: one(orders, {
    fields: [payments.orderId],
    references: [orders.id],
  }),
  verifiedByUser: one(users, {
    fields: [payments.verifiedByUserId],
    references: [users.id],
  }),
  transactions: many(paymentTransactions),
}));

export const paymentTransactionsRelations = relations(
  paymentTransactions,
  ({ one }) => ({
    restaurant: one(restaurants, {
      fields: [paymentTransactions.restaurantId],
      references: [restaurants.id],
    }),
    payment: one(payments, {
      fields: [paymentTransactions.paymentId],
      references: [payments.id],
    }),
    performedByUser: one(users, {
      fields: [paymentTransactions.performedByUserId],
      references: [users.id],
    }),
  })
);

export const outboxEventsRelations = relations(outboxEvents, ({ one }) => ({
  restaurant: one(restaurants, {
    fields: [outboxEvents.restaurantId],
    references: [restaurants.id],
  }),
}));
