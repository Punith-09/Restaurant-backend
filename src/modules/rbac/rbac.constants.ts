export const SYSTEM_ROLE_CODES = {
  SUPER_ADMIN: "SUPER_ADMIN",
  RESTAURANT_OWNER: "RESTAURANT_OWNER",
  RESTAURANT_MANAGER: "RESTAURANT_MANAGER",
  RESTAURANT_STAFF: "RESTAURANT_STAFF",
} as const;

export type SystemRoleCode =
  (typeof SYSTEM_ROLE_CODES)[keyof typeof SYSTEM_ROLE_CODES];

export const PERMISSIONS = {
  RESTAURANTS_CREATE: "restaurants:create",
  RESTAURANTS_READ: "restaurants:read",
  RESTAURANTS_UPDATE: "restaurants:update",
  SETTINGS_READ: "settings:read",
  SETTINGS_WRITE: "settings:write",
  STAFF_READ: "staff:read",
  STAFF_WRITE: "staff:write",
  ROLES_READ: "roles:read",
  ROLES_WRITE: "roles:write",
  MENU_READ: "menu:read",
  MENU_WRITE: "menu:write",
  ORDERS_READ: "orders:read",
  ORDERS_WRITE: "orders:write",
  ORDERS_PAUSE: "orders:pause",
  PAYMENTS_READ: "payments:read",
  PAYMENTS_VERIFY: "payments:verify",
  ANALYTICS_READ: "analytics:read",
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export interface PermissionSeedDefinition {
  code: PermissionCode;
  module: string;
  description: string;
}

export const PERMISSION_DEFINITIONS: readonly PermissionSeedDefinition[] = [
  {
    code: PERMISSIONS.RESTAURANTS_CREATE,
    module: "restaurants",
    description: "Create new restaurant tenants on the platform",
  },
  {
    code: PERMISSIONS.RESTAURANTS_READ,
    module: "restaurants",
    description: "View restaurant profile and operating hours",
  },
  {
    code: PERMISSIONS.RESTAURANTS_UPDATE,
    module: "restaurants",
    description: "Update restaurant profile and core details",
  },
  {
    code: PERMISSIONS.SETTINGS_READ,
    module: "settings",
    description: "Read restaurant ordering and payment settings",
  },
  {
    code: PERMISSIONS.SETTINGS_WRITE,
    module: "settings",
    description: "Modify restaurant ordering, tax, and payment settings",
  },
  {
    code: PERMISSIONS.STAFF_READ,
    module: "staff",
    description: "View staff members assigned to the restaurant",
  },
  {
    code: PERMISSIONS.STAFF_WRITE,
    module: "staff",
    description: "Add, update roles, suspend, or remove restaurant staff",
  },
  {
    code: PERMISSIONS.ROLES_READ,
    module: "rbac",
    description: "View available roles and their permissions",
  },
  {
    code: PERMISSIONS.ROLES_WRITE,
    module: "rbac",
    description: "Create and manage custom restaurant roles and permissions",
  },
  {
    code: PERMISSIONS.MENU_READ,
    module: "menu",
    description: "View restaurant categories, menu items, and variants",
  },
  {
    code: PERMISSIONS.MENU_WRITE,
    module: "menu",
    description: "Create, edit, and toggle availability of menu items",
  },
  {
    code: PERMISSIONS.ORDERS_READ,
    module: "orders",
    description: "View incoming and historical orders",
  },
  {
    code: PERMISSIONS.ORDERS_WRITE,
    module: "orders",
    description: "Confirm, prepare, ready, complete, or cancel orders",
  },
  {
    code: PERMISSIONS.ORDERS_PAUSE,
    module: "orders",
    description: "Pause and resume incoming customer orders for the restaurant",
  },
  {
    code: PERMISSIONS.PAYMENTS_READ,
    module: "payments",
    description: "View payment records and transaction logs",
  },
  {
    code: PERMISSIONS.PAYMENTS_VERIFY,
    module: "payments",
    description: "Manually verify static UPI QR or counter payments",
  },
  {
    code: PERMISSIONS.ANALYTICS_READ,
    module: "analytics",
    description: "View restaurant sales and order analytics",
  },
];

export interface RoleSeedDefinition {
  code: SystemRoleCode;
  name: string;
  description: string;
  permissions: readonly PermissionCode[];
}

export const SYSTEM_ROLE_DEFINITIONS: readonly RoleSeedDefinition[] = [
  {
    code: SYSTEM_ROLE_CODES.SUPER_ADMIN,
    name: "Super Admin",
    description: "Platform-wide administrator with cross-tenant management rights",
    permissions: Object.values(PERMISSIONS),
  },
  {
    code: SYSTEM_ROLE_CODES.RESTAURANT_OWNER,
    name: "Restaurant Owner",
    description:
      "Full administrative control over an assigned restaurant, staff, settings, and operations",
    permissions: [
      PERMISSIONS.RESTAURANTS_READ,
      PERMISSIONS.RESTAURANTS_UPDATE,
      PERMISSIONS.SETTINGS_READ,
      PERMISSIONS.SETTINGS_WRITE,
      PERMISSIONS.STAFF_READ,
      PERMISSIONS.STAFF_WRITE,
      PERMISSIONS.ROLES_READ,
      PERMISSIONS.ROLES_WRITE,
      PERMISSIONS.MENU_READ,
      PERMISSIONS.MENU_WRITE,
      PERMISSIONS.ORDERS_READ,
      PERMISSIONS.ORDERS_WRITE,
      PERMISSIONS.ORDERS_PAUSE,
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.PAYMENTS_VERIFY,
      PERMISSIONS.ANALYTICS_READ,
    ],
  },
  {
    code: SYSTEM_ROLE_CODES.RESTAURANT_MANAGER,
    name: "Restaurant Manager",
    description:
      "Operational manager for menu, orders, payment verification, and analytics",
    permissions: [
      PERMISSIONS.RESTAURANTS_READ,
      PERMISSIONS.SETTINGS_READ,
      PERMISSIONS.STAFF_READ,
      PERMISSIONS.ROLES_READ,
      PERMISSIONS.MENU_READ,
      PERMISSIONS.MENU_WRITE,
      PERMISSIONS.ORDERS_READ,
      PERMISSIONS.ORDERS_WRITE,
      PERMISSIONS.ORDERS_PAUSE,
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.PAYMENTS_VERIFY,
      PERMISSIONS.ANALYTICS_READ,
    ],
  },
  {
    code: SYSTEM_ROLE_CODES.RESTAURANT_STAFF,
    name: "Restaurant Staff",
    description:
      "Kitchen and counter staff who view menus and handle live orders and payment verifications",
    permissions: [
      PERMISSIONS.RESTAURANTS_READ,
      PERMISSIONS.MENU_READ,
      PERMISSIONS.ORDERS_READ,
      PERMISSIONS.ORDERS_WRITE,
      PERMISSIONS.ORDERS_PAUSE,
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.PAYMENTS_VERIFY,
    ],
  },
];
