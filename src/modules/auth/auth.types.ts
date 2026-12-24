export interface AuthenticatedUser {
  userId: string;
  email: string;
  fullName: string;
  isPlatformAdmin: boolean;
  sessionId: string;
}

export interface TenantMembership {
  staffId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantSlug: string;
  roleId: string;
  roleCode: string;
  roleName: string;
  permissions: string[];
}

export interface TenantContext {
  restaurantId: string;
  staffId: string | null;
  roleId: string | null;
  roleCode: string;
  isPlatformAdmin: boolean;
  permissions: ReadonlySet<string>;
}
