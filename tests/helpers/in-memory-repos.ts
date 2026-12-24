import crypto from "node:crypto";
import { generateOpaqueToken, hashPassword } from "../../src/modules/auth/auth.crypto";
import type {
  ActiveSessionContext,
  AuthRepository,
  PasswordResetTokenRecord,
  RestaurantBasicRecord,
  SessionRecord,
  UserRecord,
} from "../../src/modules/auth/auth.repository";
import type { TenantMembership } from "../../src/modules/auth/auth.types";
import type { PasswordResetNotifier } from "../../src/modules/auth/password-reset.notifier";
import { SYSTEM_ROLE_CODES, SYSTEM_ROLE_DEFINITIONS, PERMISSION_DEFINITIONS } from "../../src/modules/rbac/rbac.constants";
import type {
  CategoryRecord,
  FoodType,
  MenuItemFilter,
  MenuItemRecord,
  MenuItemVariantRecord,
  MenuRepository,
  VariantSelectionType,
} from "../../src/modules/menu/menu.repository";
import {
  buildStatusTimestampPatch,
  type OrderActorType,
  type OrderStatus,
} from "../../src/modules/orders/order-status.service";
import type {
  CreateOrderWithPaymentInput,
  OrderItemRecord,
  OrdersRepository,
  OrderStatusHistoryRecord,
  OrderWithRelations,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  PaymentTransactionStatus,
  PaymentTransactionType,
  ReadyPickupTokenView,
} from "../../src/modules/orders/orders.repository";
import { TokenService } from "../../src/modules/tokens/token.service";
import type {
  EnqueueOutboxEventInput,
  OutboxEventRecord,
  OutboxRepository,
} from "../../src/realtime/outbox.repository";
import type {
  PermissionRecord,
  RbacRepository,
  RoleWithPermissions,
} from "../../src/modules/rbac/rbac.repository";
import type {
  CreateRestaurantRepoInput,
  RestaurantOperatingHourRecord,
  RestaurantRecord,
  RestaurantsRepository,
  RestaurantSettingsRecord,
  RestaurantWithDetails,
  UpdateRestaurantRepoInput,
  UpdateRestaurantSettingsRepoInput,
  UpsertOperatingHourInput,
} from "../../src/modules/restaurants/restaurants.repository";
import type {
  RoleLookupRecord,
  StaffMemberView,
  StaffRepository,
  StaffStatus,
} from "../../src/modules/staff/staff.repository";

interface StoredRole {
  id: string;
  restaurantId: string | null;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
}

interface StoredStaff {
  id: string;
  restaurantId: string;
  userId: string;
  roleId: string;
  status: StaffStatus;
  invitedByUserId: string | null;
  joinedAt: Date | null;
  createdAt: Date;
}

export class InMemoryDataStore {
  users = new Map<string, UserRecord>();
  sessions = new Map<string, SessionRecord>();
  passwordResetTokens = new Map<string, PasswordResetTokenRecord>();
  restaurants = new Map<string, RestaurantRecord>();
  settings = new Map<string, RestaurantSettingsRecord>();
  operatingHours = new Map<string, RestaurantOperatingHourRecord[]>();
  permissions = new Map<string, PermissionRecord>();
  roles = new Map<string, StoredRole>();
  rolePermissions = new Map<string, Set<string>>();
  staff = new Map<string, StoredStaff>();
  categories = new Map<string, CategoryRecord & { deletedAt: Date | null }>();
  menuItems = new Map<
    string,
    Omit<MenuItemRecord, "variants"> & { deletedAt: Date | null }
  >();
  menuItemVariants = new Map<
    string,
    MenuItemVariantRecord & { deletedAt: Date | null }
  >();
  dailyTokenCounters = new Map<string, number>();
  orders = new Map<string, OrderWithRelations>();
  payments = new Map<string, PaymentRecord>();
  paymentTransactions: Array<{
    id: string;
    restaurantId: string;
    paymentId: string;
    transactionType: PaymentTransactionType;
    status: PaymentTransactionStatus;
    amountPaise: number;
    providerTransactionId: string | null;
    idempotencyKey: string | null;
  }> = [];
  outboxEvents = new Map<string, OutboxEventRecord>();
  sentResetTokens: Array<{ email: string; resetToken: string; expiresAt: Date }> =
    [];

  constructor() {
    this.seedRbac();
  }

  private seedRbac(): void {
    const permIdByCode = new Map<string, string>();
    for (const def of PERMISSION_DEFINITIONS) {
      const id = crypto.randomUUID();
      this.permissions.set(id, {
        id,
        code: def.code,
        module: def.module,
        description: def.description,
      });
      permIdByCode.set(def.code, id);
    }

    for (const roleDef of SYSTEM_ROLE_DEFINITIONS) {
      const id = crypto.randomUUID();
      this.roles.set(id, {
        id,
        restaurantId: null,
        code: roleDef.code,
        name: roleDef.name,
        description: roleDef.description,
        isSystem: true,
      });
      const permIds = new Set<string>();
      for (const code of roleDef.permissions) {
        const permId = permIdByCode.get(code);
        if (permId) {
          permIds.add(permId);
        }
      }
      this.rolePermissions.set(id, permIds);
    }
  }

  async seedUser(input: {
    email: string;
    fullName: string;
    password: string;
    isPlatformAdmin?: boolean;
    isActive?: boolean;
  }): Promise<UserRecord> {
    const id = crypto.randomUUID();
    const record: UserRecord = {
      id,
      email: input.email.toLowerCase(),
      phone: null,
      fullName: input.fullName,
      passwordHash: await hashPassword(input.password),
      isEmailVerified: true,
      isPlatformAdmin: input.isPlatformAdmin ?? false,
      isActive: input.isActive ?? true,
      lastLoginAt: null,
      deletedAt: null,
    };
    this.users.set(id, record);
    return record;
  }

  seedRestaurant(input: { name: string; slug: string }): RestaurantRecord {
    const id = crypto.randomUUID();
    const now = new Date();
    const restaurant: RestaurantRecord = {
      id,
      name: input.name,
      slug: input.slug,
      qrCodeToken: generateOpaqueToken(16),
      description: null,
      phone: null,
      email: null,
      addressLine1: null,
      addressLine2: null,
      city: "Bengaluru",
      state: "Karnataka",
      postalCode: "560001",
      countryCode: "IN",
      timezone: "Asia/Kolkata",
      currency: "INR",
      gstNumber: null,
      fssaiLicenseNumber: null,
      logoUrl: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.restaurants.set(id, restaurant);
    this.settings.set(id, {
      id: crypto.randomUUID(),
      restaurantId: id,
      isAcceptingOrders: true,
      pauseReason: null,
      autoConfirmPaidOrders: true,
      allowStaticUpiQr: false,
      staticUpiVpa: null,
      staticUpiMerchantName: null,
      staticUpiQrImageUrl: null,
      allowOnlineGateway: false,
      onlineGatewayProvider: null,
      allowPayAtCounter: false,
      tokenPrefix: "",
      estimatedPrepMinutes: 15,
      taxPercentageBasisPoints: 500,
      packagingFeePaise: 0,
    });
    this.operatingHours.set(
      id,
      Array.from({ length: 7 }, (_, dayOfWeek) => ({
        id: crypto.randomUUID(),
        restaurantId: id,
        dayOfWeek,
        isClosed: false,
        openTime: "09:00:00",
        closeTime: "22:00:00",
      }))
    );
    return restaurant;
  }

  assignStaff(input: {
    restaurantId: string;
    userId: string;
    roleCode: string;
    status?: StaffStatus;
  }): StoredStaff {
    const role = Array.from(this.roles.values()).find(
      (r) =>
        r.code === input.roleCode &&
        (r.restaurantId === null || r.restaurantId === input.restaurantId)
    );
    if (!role) {
      throw new Error(`Role ${input.roleCode} not found`);
    }
    const staff: StoredStaff = {
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      userId: input.userId,
      roleId: role.id,
      status: input.status ?? "ACTIVE",
      invitedByUserId: null,
      joinedAt: new Date(),
      createdAt: new Date(),
    };
    this.staff.set(staff.id, staff);
    return staff;
  }

  getPermissionCodesForRole(roleId: string): string[] {
    const permIds = this.rolePermissions.get(roleId) ?? new Set<string>();
    return Array.from(permIds)
      .map((pid) => this.permissions.get(pid)?.code)
      .filter((code): code is string => Boolean(code))
      .sort();
  }
}

export class InMemoryAuthRepository implements AuthRepository {
  constructor(private readonly store: InMemoryDataStore) {}

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.store.users.values()) {
      if (user.email === normalized && !user.deletedAt) {
        return user;
      }
    }
    return null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const user = this.store.users.get(userId);
    return user && !user.deletedAt ? user : null;
  }

  async updateUserLastLogin(userId: string, at: Date): Promise<void> {
    const user = this.store.users.get(userId);
    if (user) {
      user.lastLoginAt = at;
    }
  }

  async updateUserPassword(
    userId: string,
    passwordHash: string
  ): Promise<void> {
    const user = this.store.users.get(userId);
    if (user) {
      user.passwordHash = passwordHash;
    }
  }

  async createSession(input: {
    id?: string;
    userId: string;
    refreshTokenHash: string;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: Date;
  }): Promise<SessionRecord> {
    const session: SessionRecord = {
      id: input.id ?? crypto.randomUUID(),
      userId: input.userId,
      refreshTokenHash: input.refreshTokenHash,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
      expiresAt: input.expiresAt,
      lastUsedAt: null,
      revokedAt: null,
      revokedReason: null,
    };
    this.store.sessions.set(session.id, session);
    return session;
  }

  async findSessionById(sessionId: string): Promise<SessionRecord | null> {
    return this.store.sessions.get(sessionId) ?? null;
  }

  async findActiveSessionContext(
    sessionId: string,
    userId: string
  ): Promise<ActiveSessionContext | null> {
    const session = this.store.sessions.get(sessionId);
    const user = this.store.users.get(userId);
    if (!session || !user) return null;
    if (session.userId !== userId) return null;
    if (session.revokedAt || session.expiresAt <= new Date()) return null;
    if (!user.isActive || user.deletedAt) return null;
    return { user, session };
  }

  async rotateSessionRefreshToken(
    sessionId: string,
    newRefreshTokenHash: string,
    expiresAt: Date,
    lastUsedAt: Date
  ): Promise<void> {
    const session = this.store.sessions.get(sessionId);
    if (session) {
      session.refreshTokenHash = newRefreshTokenHash;
      session.expiresAt = expiresAt;
      session.lastUsedAt = lastUsedAt;
    }
  }

  async revokeSession(sessionId: string, reason: string): Promise<void> {
    const session = this.store.sessions.get(sessionId);
    if (session && !session.revokedAt) {
      session.revokedAt = new Date();
      session.revokedReason = reason;
    }
  }

  async revokeAllUserSessions(
    userId: string,
    reason: string,
    exceptSessionId?: string
  ): Promise<void> {
    for (const session of this.store.sessions.values()) {
      if (
        session.userId === userId &&
        session.id !== exceptSessionId &&
        !session.revokedAt
      ) {
        session.revokedAt = new Date();
        session.revokedReason = reason;
      }
    }
  }

  async invalidateUnusedPasswordResetTokens(userId: string): Promise<void> {
    for (const token of this.store.passwordResetTokens.values()) {
      if (token.userId === userId && !token.usedAt) {
        token.usedAt = new Date();
      }
    }
  }

  async createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    requestedIp: string | null;
  }): Promise<PasswordResetTokenRecord> {
    const record: PasswordResetTokenRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      usedAt: null,
    };
    this.store.passwordResetTokens.set(record.id, record);
    return record;
  }

  async findValidPasswordResetToken(
    tokenHash: string
  ): Promise<PasswordResetTokenRecord | null> {
    const now = new Date();
    for (const token of this.store.passwordResetTokens.values()) {
      if (
        token.tokenHash === tokenHash &&
        !token.usedAt &&
        token.expiresAt > now
      ) {
        return token;
      }
    }
    return null;
  }

  async markPasswordResetTokenUsed(tokenId: string): Promise<void> {
    const token = this.store.passwordResetTokens.get(tokenId);
    if (token) {
      token.usedAt = new Date();
    }
  }

  async getUserMemberships(userId: string): Promise<TenantMembership[]> {
    const result: TenantMembership[] = [];
    for (const staff of this.store.staff.values()) {
      if (staff.userId !== userId || staff.status !== "ACTIVE") continue;
      const restaurant = this.store.restaurants.get(staff.restaurantId);
      const role = this.store.roles.get(staff.roleId);
      if (!restaurant || !restaurant.isActive || !role) continue;
      result.push({
        staffId: staff.id,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        restaurantSlug: restaurant.slug,
        roleId: role.id,
        roleCode: role.code,
        roleName: role.name,
        permissions: this.store.getPermissionCodesForRole(role.id),
      });
    }
    return result;
  }

  async findTenantMembership(
    userId: string,
    restaurantId: string
  ): Promise<TenantMembership | null> {
    const memberships = await this.getUserMemberships(userId);
    return memberships.find((m) => m.restaurantId === restaurantId) ?? null;
  }

  async findActiveRestaurantById(
    restaurantId: string
  ): Promise<RestaurantBasicRecord | null> {
    const restaurant = this.store.restaurants.get(restaurantId);
    if (!restaurant || !restaurant.isActive) return null;
    return {
      id: restaurant.id,
      name: restaurant.name,
      slug: restaurant.slug,
      isActive: restaurant.isActive,
    };
  }
}

export class InMemoryRestaurantsRepository implements RestaurantsRepository {
  constructor(private readonly store: InMemoryDataStore) {}

  async findBySlug(slug: string): Promise<RestaurantRecord | null> {
    for (const r of this.store.restaurants.values()) {
      if (r.slug === slug) return r;
    }
    return null;
  }

  async findPublicBySlugWithDetails(
    slug: string
  ): Promise<RestaurantWithDetails | null> {
    const restaurant = await this.findBySlug(slug);
    if (!restaurant || !restaurant.isActive) return null;
    return this.findByIdWithDetails(restaurant.id);
  }

  async findByIdWithDetails(
    id: string
  ): Promise<RestaurantWithDetails | null> {
    const restaurant = this.store.restaurants.get(id);
    if (!restaurant) return null;
    return {
      ...restaurant,
      settings: this.store.settings.get(id) ?? null,
      operatingHours: this.store.operatingHours.get(id) ?? [],
    };
  }

  async listAllActive(): Promise<RestaurantRecord[]> {
    return Array.from(this.store.restaurants.values()).filter(
      (r) => r.isActive
    );
  }

  async listForUser(userId: string) {
    const rows: Array<
      RestaurantRecord & { roleCode: string; roleName: string }
    > = [];
    for (const staff of this.store.staff.values()) {
      if (staff.userId !== userId || staff.status !== "ACTIVE") continue;
      const restaurant = this.store.restaurants.get(staff.restaurantId);
      const role = this.store.roles.get(staff.roleId);
      if (!restaurant || !restaurant.isActive || !role) continue;
      rows.push({
        ...restaurant,
        roleCode: role.code,
        roleName: role.name,
      });
    }
    return rows;
  }

  async createWithDefaults(
    input: CreateRestaurantRepoInput
  ): Promise<RestaurantWithDetails> {
    const created = this.store.seedRestaurant({
      name: input.name,
      slug: input.slug,
    });
    created.qrCodeToken = input.qrCodeToken;
    created.timezone = input.timezone;

    if (input.owner) {
      let user = Array.from(this.store.users.values()).find(
        (u) => u.email === input.owner!.email.toLowerCase()
      );
      if (!user) {
        user = await this.store.seedUser({
          email: input.owner.email,
          fullName: input.owner.fullName,
          password: input.owner.password,
        });
      }
      this.store.assignStaff({
        restaurantId: created.id,
        userId: user.id,
        roleCode: SYSTEM_ROLE_CODES.RESTAURANT_OWNER,
      });
    }

    return (await this.findByIdWithDetails(created.id))!;
  }

  async updateById(
    restaurantId: string,
    input: UpdateRestaurantRepoInput
  ): Promise<RestaurantRecord | null> {
    const restaurant = this.store.restaurants.get(restaurantId);
    if (!restaurant) return null;
    Object.assign(restaurant, input, { updatedAt: new Date() });
    return restaurant;
  }

  async getSettingsByRestaurantId(
    restaurantId: string
  ): Promise<RestaurantSettingsRecord | null> {
    return this.store.settings.get(restaurantId) ?? null;
  }

  async updateSettingsByRestaurantId(
    restaurantId: string,
    input: UpdateRestaurantSettingsRepoInput
  ): Promise<RestaurantSettingsRecord | null> {
    const settings = this.store.settings.get(restaurantId);
    if (!settings) return null;
    Object.assign(settings, input);
    return settings;
  }

  async getOperatingHoursByRestaurantId(
    restaurantId: string
  ): Promise<RestaurantOperatingHourRecord[]> {
    return [...(this.store.operatingHours.get(restaurantId) ?? [])].sort(
      (a, b) => a.dayOfWeek - b.dayOfWeek
    );
  }

  async replaceOperatingHours(
    restaurantId: string,
    hours: UpsertOperatingHourInput[]
  ): Promise<RestaurantOperatingHourRecord[]> {
    const existing = [...(this.store.operatingHours.get(restaurantId) ?? [])];
    for (const entry of hours) {
      const idx = existing.findIndex((h) => h.dayOfWeek === entry.dayOfWeek);
      const record: RestaurantOperatingHourRecord = {
        id: idx >= 0 ? existing[idx]!.id : crypto.randomUUID(),
        restaurantId,
        dayOfWeek: entry.dayOfWeek,
        isClosed: entry.isClosed,
        openTime: entry.openTime,
        closeTime: entry.closeTime,
      };
      if (idx >= 0) {
        existing[idx] = record;
      } else {
        existing.push(record);
      }
    }
    this.store.operatingHours.set(restaurantId, existing);
    return this.getOperatingHoursByRestaurantId(restaurantId);
  }
}

export class InMemoryStaffRepository implements StaffRepository {
  constructor(private readonly store: InMemoryDataStore) {}

  private toView(staff: StoredStaff): StaffMemberView | null {
    const user = this.store.users.get(staff.userId);
    const role = this.store.roles.get(staff.roleId);
    if (!user || !role || user.deletedAt) return null;
    return {
      id: staff.id,
      restaurantId: staff.restaurantId,
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      roleId: role.id,
      roleCode: role.code,
      roleName: role.name,
      status: staff.status,
      joinedAt: staff.joinedAt,
      createdAt: staff.createdAt,
    };
  }

  async listByRestaurant(restaurantId: string): Promise<StaffMemberView[]> {
    return Array.from(this.store.staff.values())
      .filter((s) => s.restaurantId === restaurantId)
      .map((s) => this.toView(s))
      .filter((v): v is StaffMemberView => Boolean(v));
  }

  async findStaffByIdInRestaurant(
    restaurantId: string,
    staffId: string
  ): Promise<StaffMemberView | null> {
    const staff = this.store.staff.get(staffId);
    if (!staff || staff.restaurantId !== restaurantId) return null;
    return this.toView(staff);
  }

  async findStaffByUserInRestaurant(
    restaurantId: string,
    userId: string
  ): Promise<StaffMemberView | null> {
    const staff = Array.from(this.store.staff.values()).find(
      (s) => s.restaurantId === restaurantId && s.userId === userId
    );
    return staff ? this.toView(staff) : null;
  }

  async countActiveOwners(restaurantId: string): Promise<number> {
    return Array.from(this.store.staff.values()).filter((s) => {
      if (s.restaurantId !== restaurantId || s.status !== "ACTIVE") return false;
      const role = this.store.roles.get(s.roleId);
      return role?.code === SYSTEM_ROLE_CODES.RESTAURANT_OWNER;
    }).length;
  }

  async findRoleForRestaurant(
    restaurantId: string,
    identifier: { roleId?: string; roleCode?: string }
  ): Promise<RoleLookupRecord | null> {
    for (const role of this.store.roles.values()) {
      if (role.restaurantId !== null && role.restaurantId !== restaurantId) {
        continue;
      }
      if (identifier.roleId && role.id === identifier.roleId) return role;
      if (identifier.roleCode && role.code === identifier.roleCode) return role;
    }
    return null;
  }

  async findUserByEmail(email: string) {
    const normalized = email.trim().toLowerCase();
    for (const user of this.store.users.values()) {
      if (user.email === normalized && !user.deletedAt) {
        return {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          phone: user.phone,
        };
      }
    }
    return null;
  }

  async createUser(input: {
    email: string;
    fullName: string;
    phone?: string | null;
    passwordHash: string;
  }): Promise<{ id: string }> {
    const id = crypto.randomUUID();
    this.store.users.set(id, {
      id,
      email: input.email.trim().toLowerCase(),
      phone: input.phone ?? null,
      fullName: input.fullName,
      passwordHash: input.passwordHash,
      isEmailVerified: false,
      isPlatformAdmin: false,
      isActive: true,
      lastLoginAt: null,
      deletedAt: null,
    });
    return { id };
  }

  async createStaffMember(input: {
    restaurantId: string;
    userId: string;
    roleId: string;
    status: StaffStatus;
    invitedByUserId: string;
  }): Promise<string> {
    const id = crypto.randomUUID();
    this.store.staff.set(id, {
      id,
      restaurantId: input.restaurantId,
      userId: input.userId,
      roleId: input.roleId,
      status: input.status,
      invitedByUserId: input.invitedByUserId,
      joinedAt: input.status === "ACTIVE" ? new Date() : null,
      createdAt: new Date(),
    });
    return id;
  }

  async updateStaffMember(
    restaurantId: string,
    staffId: string,
    input: { roleId?: string; status?: StaffStatus }
  ): Promise<void> {
    const staff = this.store.staff.get(staffId);
    if (!staff || staff.restaurantId !== restaurantId) return;
    if (input.roleId) staff.roleId = input.roleId;
    if (input.status) staff.status = input.status;
  }

  async deleteStaffMember(
    restaurantId: string,
    staffId: string
  ): Promise<void> {
    const staff = this.store.staff.get(staffId);
    if (staff && staff.restaurantId === restaurantId) {
      this.store.staff.delete(staffId);
    }
  }
}

export class InMemoryRbacRepository implements RbacRepository {
  constructor(private readonly store: InMemoryDataStore) {}

  async listAllPermissions(): Promise<PermissionRecord[]> {
    return Array.from(this.store.permissions.values());
  }

  async findPermissionsByCodes(codes: string[]): Promise<PermissionRecord[]> {
    const codeSet = new Set(codes);
    return Array.from(this.store.permissions.values()).filter((p) =>
      codeSet.has(p.code)
    );
  }

  async listRoles(options: {
    restaurantId?: string;
    includeSuperAdmin: boolean;
  }): Promise<RoleWithPermissions[]> {
    return Array.from(this.store.roles.values())
      .filter((r) => {
        if (options.restaurantId) {
          return r.restaurantId === null || r.restaurantId === options.restaurantId;
        }
        return r.restaurantId === null;
      })
      .filter((r) => options.includeSuperAdmin || r.code !== "SUPER_ADMIN")
      .map((r) => ({
        ...r,
        permissions: this.store.getPermissionCodesForRole(r.id),
      }));
  }

  async findRoleByIdInRestaurant(
    restaurantId: string,
    roleId: string
  ): Promise<RoleWithPermissions | null> {
    const role = this.store.roles.get(roleId);
    if (!role || role.restaurantId !== restaurantId) return null;
    return {
      ...role,
      permissions: this.store.getPermissionCodesForRole(role.id),
    };
  }

  async findRoleByCodeInRestaurant(
    restaurantId: string,
    code: string
  ): Promise<RoleWithPermissions | null> {
    const role = Array.from(this.store.roles.values()).find(
      (r) =>
        r.code === code &&
        (r.restaurantId === null || r.restaurantId === restaurantId)
    );
    if (!role) return null;
    return {
      ...role,
      permissions: this.store.getPermissionCodesForRole(role.id),
    };
  }

  async createTenantRole(input: {
    restaurantId: string;
    code: string;
    name: string;
    description?: string | null;
    permissionIds: string[];
  }): Promise<RoleWithPermissions> {
    const id = crypto.randomUUID();
    const role: StoredRole = {
      id,
      restaurantId: input.restaurantId,
      code: input.code,
      name: input.name,
      description: input.description ?? null,
      isSystem: false,
    };
    this.store.roles.set(id, role);
    this.store.rolePermissions.set(id, new Set(input.permissionIds));
    return {
      ...role,
      permissions: this.store.getPermissionCodesForRole(id),
    };
  }

  async replaceRolePermissions(
    roleId: string,
    permissionIds: string[]
  ): Promise<void> {
    this.store.rolePermissions.set(roleId, new Set(permissionIds));
  }
}

export class InMemoryPasswordResetNotifier implements PasswordResetNotifier {
  constructor(private readonly store: InMemoryDataStore) {}

  async sendPasswordReset(payload: {
    email: string;
    fullName: string;
    resetToken: string;
    expiresAt: Date;
  }): Promise<void> {
    this.store.sentResetTokens.push({
      email: payload.email,
      resetToken: payload.resetToken,
      expiresAt: payload.expiresAt,
    });
  }
}

export class InMemoryMenuRepository implements MenuRepository {
  constructor(private readonly store: InMemoryDataStore) {}

  async listCategories(
    restaurantId: string,
    activeOnly = false
  ): Promise<CategoryRecord[]> {
    return Array.from(this.store.categories.values())
      .filter(
        (c) =>
          c.restaurantId === restaurantId &&
          !c.deletedAt &&
          (!activeOnly || c.isActive)
      )
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }

  async findCategoryById(
    restaurantId: string,
    categoryId: string
  ): Promise<CategoryRecord | null> {
    const c = this.store.categories.get(categoryId);
    if (!c || c.restaurantId !== restaurantId || c.deletedAt) return null;
    return c;
  }

  async findCategoryByName(
    restaurantId: string,
    name: string
  ): Promise<CategoryRecord | null> {
    for (const c of this.store.categories.values()) {
      if (c.restaurantId === restaurantId && c.name === name && !c.deletedAt) {
        return c;
      }
    }
    return null;
  }

  async createCategory(input: {
    restaurantId: string;
    name: string;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  }): Promise<CategoryRecord> {
    const now = new Date();
    const record = {
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      name: input.name,
      description: input.description ?? null,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.store.categories.set(record.id, record);
    return record;
  }

  async updateCategory(
    restaurantId: string,
    categoryId: string,
    input: {
      name?: string;
      description?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    }
  ): Promise<CategoryRecord | null> {
    const c = this.store.categories.get(categoryId);
    if (!c || c.restaurantId !== restaurantId || c.deletedAt) return null;
    Object.assign(c, input, { updatedAt: new Date() });
    return c;
  }

  async countActiveItemsInCategory(
    restaurantId: string,
    categoryId: string
  ): Promise<number> {
    return Array.from(this.store.menuItems.values()).filter(
      (i) =>
        i.restaurantId === restaurantId &&
        i.categoryId === categoryId &&
        !i.deletedAt
    ).length;
  }

  async softDeleteCategory(
    restaurantId: string,
    categoryId: string
  ): Promise<void> {
    const c = this.store.categories.get(categoryId);
    if (c && c.restaurantId === restaurantId && !c.deletedAt) {
      c.deletedAt = new Date();
      c.isActive = false;
    }
  }

  private hydrateItem(
    item: Omit<MenuItemRecord, "variants"> & { deletedAt: Date | null },
    availableVariantsOnly: boolean
  ): MenuItemRecord {
    const variants = Array.from(this.store.menuItemVariants.values())
      .filter(
        (v) =>
          v.restaurantId === item.restaurantId &&
          v.menuItemId === item.id &&
          !v.deletedAt &&
          (!availableVariantsOnly || v.isAvailable)
      )
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

    return { ...item, variants };
  }

  async listMenuItems(
    restaurantId: string,
    filter: MenuItemFilter = {}
  ): Promise<MenuItemRecord[]> {
    return Array.from(this.store.menuItems.values())
      .filter((item) => {
        if (item.restaurantId !== restaurantId || item.deletedAt) return false;
        if (filter.categoryId && item.categoryId !== filter.categoryId) {
          return false;
        }
        if (filter.foodType && item.foodType !== filter.foodType) return false;
        if (filter.activeOnly && !item.isAvailable) return false;
        if (
          !filter.activeOnly &&
          filter.isAvailable !== undefined &&
          item.isAvailable !== filter.isAvailable
        ) {
          return false;
        }
        if (
          filter.isFeatured !== undefined &&
          item.isFeatured !== filter.isFeatured
        ) {
          return false;
        }
        if (filter.q && filter.q.trim().length > 0) {
          const needle = filter.q.trim().toLowerCase();
          const inName = item.name.toLowerCase().includes(needle);
          const inDesc = (item.description ?? "").toLowerCase().includes(needle);
          if (!inName && !inDesc) return false;
        }
        return true;
      })
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((item) => this.hydrateItem(item, Boolean(filter.activeOnly)));
  }

  async findMenuItemById(
    restaurantId: string,
    menuItemId: string
  ): Promise<MenuItemRecord | null> {
    const item = this.store.menuItems.get(menuItemId);
    if (!item || item.restaurantId !== restaurantId || item.deletedAt) {
      return null;
    }
    return this.hydrateItem(item, false);
  }

  async createMenuItem(input: {
    restaurantId: string;
    categoryId: string;
    name: string;
    description?: string | null;
    imageUrl?: string | null;
    foodType?: FoodType;
    basePricePaise: number;
    isAvailable?: boolean;
    isFeatured?: boolean;
    sortOrder?: number;
    prepTimeMinutes?: number | null;
  }): Promise<MenuItemRecord> {
    const now = new Date();
    const record = {
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      categoryId: input.categoryId,
      name: input.name,
      description: input.description ?? null,
      imageUrl: input.imageUrl ?? null,
      foodType: input.foodType ?? ("VEG" as FoodType),
      basePricePaise: input.basePricePaise,
      isAvailable: input.isAvailable ?? true,
      isFeatured: input.isFeatured ?? false,
      sortOrder: input.sortOrder ?? 0,
      prepTimeMinutes: input.prepTimeMinutes ?? null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.store.menuItems.set(record.id, record);
    return { ...record, variants: [] };
  }

  async updateMenuItem(
    restaurantId: string,
    menuItemId: string,
    input: {
      categoryId?: string;
      name?: string;
      description?: string | null;
      imageUrl?: string | null;
      foodType?: FoodType;
      basePricePaise?: number;
      isAvailable?: boolean;
      isFeatured?: boolean;
      sortOrder?: number;
      prepTimeMinutes?: number | null;
    }
  ): Promise<MenuItemRecord | null> {
    const item = this.store.menuItems.get(menuItemId);
    if (!item || item.restaurantId !== restaurantId || item.deletedAt) {
      return null;
    }
    Object.assign(item, input, { updatedAt: new Date() });
    return this.hydrateItem(item, false);
  }

  async softDeleteMenuItem(
    restaurantId: string,
    menuItemId: string
  ): Promise<void> {
    const item = this.store.menuItems.get(menuItemId);
    if (item && item.restaurantId === restaurantId && !item.deletedAt) {
      item.deletedAt = new Date();
      item.isAvailable = false;
    }
  }

  async findVariantById(
    restaurantId: string,
    menuItemId: string,
    variantId: string
  ): Promise<MenuItemVariantRecord | null> {
    const v = this.store.menuItemVariants.get(variantId);
    if (
      !v ||
      v.restaurantId !== restaurantId ||
      v.menuItemId !== menuItemId ||
      v.deletedAt
    ) {
      return null;
    }
    return v;
  }

  async createVariant(input: {
    restaurantId: string;
    menuItemId: string;
    groupName: string;
    selectionType: VariantSelectionType;
    name: string;
    priceDeltaPaise: number;
    isDefault?: boolean;
    isAvailable?: boolean;
    sortOrder?: number;
  }): Promise<MenuItemVariantRecord> {
    const now = new Date();
    const record = {
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      menuItemId: input.menuItemId,
      groupName: input.groupName,
      selectionType: input.selectionType,
      name: input.name,
      priceDeltaPaise: input.priceDeltaPaise,
      isDefault: input.isDefault ?? false,
      isAvailable: input.isAvailable ?? true,
      sortOrder: input.sortOrder ?? 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.store.menuItemVariants.set(record.id, record);
    return record;
  }

  async updateVariant(
    restaurantId: string,
    menuItemId: string,
    variantId: string,
    input: {
      groupName?: string;
      selectionType?: VariantSelectionType;
      name?: string;
      priceDeltaPaise?: number;
      isDefault?: boolean;
      isAvailable?: boolean;
      sortOrder?: number;
    }
  ): Promise<MenuItemVariantRecord | null> {
    const v = this.store.menuItemVariants.get(variantId);
    if (
      !v ||
      v.restaurantId !== restaurantId ||
      v.menuItemId !== menuItemId ||
      v.deletedAt
    ) {
      return null;
    }
    Object.assign(v, input, { updatedAt: new Date() });
    return v;
  }

  async softDeleteVariant(
    restaurantId: string,
    menuItemId: string,
    variantId: string
  ): Promise<void> {
    const v = this.store.menuItemVariants.get(variantId);
    if (
      v &&
      v.restaurantId === restaurantId &&
      v.menuItemId === menuItemId &&
      !v.deletedAt
    ) {
      v.deletedAt = new Date();
      v.isAvailable = false;
    }
  }
}

export class InMemoryOrdersRepository implements OrdersRepository {
  private readonly tokenService = new TokenService();

  constructor(private readonly store: InMemoryDataStore) {}

  private cloneOrder(order: OrderWithRelations): OrderWithRelations {
    return {
      ...order,
      items: order.items.map((i) => ({ ...i })),
      statusHistory: order.statusHistory.map((h) => ({ ...h })),
      payments: order.payments.map((p) => ({
        ...(this.store.payments.get(p.id) ?? p),
      })),
    };
  }

  async findOrderByIdempotencyKey(
    restaurantId: string,
    idempotencyKey: string
  ): Promise<OrderWithRelations | null> {
    for (const order of this.store.orders.values()) {
      if (
        order.restaurantId === restaurantId &&
        order.idempotencyKey === idempotencyKey
      ) {
        return this.cloneOrder(order);
      }
    }
    return null;
  }

  async findOrderByIdInRestaurant(
    restaurantId: string,
    orderId: string
  ): Promise<OrderWithRelations | null> {
    const order = this.store.orders.get(orderId);
    if (!order || order.restaurantId !== restaurantId) return null;
    return this.cloneOrder(order);
  }

  async listOrdersByRestaurant(
    restaurantId: string,
    filter: {
      status?: OrderStatus;
      statuses?: OrderStatus[];
      businessDate?: string;
      fromDate?: string;
      toDate?: string;
      search?: string;
      limit?: number;
      offset?: number;
      sortOrder?: "asc" | "desc";
    } = {}
  ): Promise<OrderWithRelations[]> {
    const filtered = Array.from(this.store.orders.values())
      .filter((o) => {
        if (o.restaurantId !== restaurantId) return false;
        if (filter.status && o.status !== filter.status) return false;
        if (
          filter.statuses &&
          filter.statuses.length > 0 &&
          !filter.statuses.includes(o.status)
        ) {
          return false;
        }
        if (filter.businessDate && o.businessDate !== filter.businessDate) {
          return false;
        }
        if (filter.fromDate && o.businessDate < filter.fromDate) return false;
        if (filter.toDate && o.businessDate > filter.toDate) return false;
        if (filter.search && filter.search.trim().length > 0) {
          const s = filter.search.trim().toLowerCase();
          const match =
            o.orderNumber.toLowerCase().includes(s) ||
            (o.tokenDisplay ?? "").toLowerCase().includes(s) ||
            (o.customerName ?? "").toLowerCase().includes(s);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) =>
        filter.sortOrder === "asc"
          ? a.createdAt.getTime() - b.createdAt.getTime()
          : b.createdAt.getTime() - a.createdAt.getTime()
      );

    const sliced =
      filter.limit !== undefined
        ? filtered.slice(filter.offset ?? 0, (filter.offset ?? 0) + filter.limit)
        : filtered;

    return sliced.map((o) => this.cloneOrder(o));
  }

  async listReadyPickupTokens(
    restaurantId: string,
    businessDate?: string
  ): Promise<ReadyPickupTokenView[]> {
    return Array.from(this.store.orders.values())
      .filter(
        (o) =>
          o.restaurantId === restaurantId &&
          o.status === "READY" &&
          o.tokenNumber !== null &&
          o.tokenDisplay !== null &&
          (!businessDate || o.businessDate === businessDate)
      )
      .sort((a, b) => (a.tokenNumber ?? 0) - (b.tokenNumber ?? 0))
      .map((o) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        tokenNumber: o.tokenNumber!,
        tokenDisplay: o.tokenDisplay!,
        readyAt: o.readyAt,
      }));
  }

  async createOrderWithPayment(
    input: CreateOrderWithPaymentInput
  ): Promise<OrderWithRelations> {
    const now = new Date();
    const orderId = crypto.randomUUID();

    const items: OrderItemRecord[] = input.items.map((item) => ({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      orderId,
      menuItemId: item.menuItemId,
      menuItemVariantId: item.menuItemVariantId,
      itemNameSnapshot: item.itemNameSnapshot,
      variantNameSnapshot: item.variantNameSnapshot,
      customizationsSnapshot: item.customizationsSnapshot,
      unitPricePaise: item.unitPricePaise,
      quantity: item.quantity,
      lineTotalPaise: item.lineTotalPaise,
      specialInstructions: item.specialInstructions,
      createdAt: now,
    }));

    const history: OrderStatusHistoryRecord[] = [
      {
        id: crypto.randomUUID(),
        restaurantId: input.restaurantId,
        orderId,
        fromStatus: null,
        toStatus: "PAYMENT_PENDING",
        actorType: "CUSTOMER",
        changedByUserId: null,
        reason: "Order placed; awaiting payment verification",
        metadata: { paymentMethod: input.payment.paymentMethod },
        createdAt: now,
      },
    ];

    const payment: PaymentRecord = {
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      orderId,
      paymentMethod: input.payment.paymentMethod,
      provider: input.payment.provider,
      status: input.payment.status,
      amountPaise: input.totalPaise,
      currency: input.currency,
      providerOrderId: input.payment.providerOrderId,
      providerPaymentId: null,
      upiReferenceNumber: null,
      verifiedByUserId: null,
      verifiedAt: null,
      failureReason: null,
      metadata: input.payment.metadata,
      createdAt: now,
      updatedAt: now,
    };

    this.store.payments.set(payment.id, payment);
    this.store.paymentTransactions.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      paymentId: payment.id,
      transactionType: "INITIATION",
      status: "PENDING",
      amountPaise: input.totalPaise,
      providerTransactionId: null,
      idempotencyKey: input.payment.initiationIdempotencyKey,
    });

    const order: OrderWithRelations = {
      id: orderId,
      restaurantId: input.restaurantId,
      orderNumber: input.orderNumber,
      businessDate: input.businessDate,
      tokenNumber: null,
      tokenDisplay: null,
      status: "PAYMENT_PENDING",
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerNotes: input.customerNotes,
      customerAccessTokenHash: input.customerAccessTokenHash,
      idempotencyKey: input.idempotencyKey,
      subtotalPaise: input.subtotalPaise,
      taxPaise: input.taxPaise,
      packagingFeePaise: input.packagingFeePaise,
      discountPaise: input.discountPaise,
      totalPaise: input.totalPaise,
      currency: input.currency,
      confirmedAt: null,
      preparingAt: null,
      readyAt: null,
      completedAt: null,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
      items,
      statusHistory: history,
      payments: [payment],
    };

    this.store.orders.set(order.id, order);
    return this.cloneOrder(order);
  }

  async transitionOrderStatus(input: {
    restaurantId: string;
    orderId: string;
    fromStatus: OrderStatus;
    toStatus: OrderStatus;
    actorType: OrderActorType;
    changedByUserId: string | null;
    reason: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<OrderWithRelations> {
    const order = this.store.orders.get(input.orderId);
    if (!order || order.restaurantId !== input.restaurantId) {
      throw new Error("Order not found");
    }
    const now = new Date();
    Object.assign(
      order,
      {
        status: input.toStatus,
        updatedAt: now,
      },
      buildStatusTimestampPatch(input.toStatus, now, input.reason)
    );
    order.statusHistory.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      orderId: order.id,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      actorType: input.actorType,
      changedByUserId: input.changedByUserId,
      reason: input.reason,
      metadata: input.metadata ?? {},
      createdAt: now,
    });
    return this.cloneOrder(order);
  }

  async findPaymentByIdInRestaurant(
    restaurantId: string,
    paymentId: string
  ): Promise<PaymentRecord | null> {
    const payment = this.store.payments.get(paymentId);
    if (!payment || payment.restaurantId !== restaurantId) return null;
    return { ...payment };
  }

  async findPaymentByProviderOrderId(
    providerOrderId: string
  ): Promise<PaymentRecord | null> {
    for (const p of this.store.payments.values()) {
      if (p.providerOrderId === providerOrderId) return { ...p };
    }
    return null;
  }

  async listPaymentsByRestaurant(
    restaurantId: string,
    filter: {
      status?: PaymentStatus;
      paymentMethod?: PaymentMethod;
    } = {}
  ): Promise<PaymentRecord[]> {
    return Array.from(this.store.payments.values())
      .filter((p) => {
        if (p.restaurantId !== restaurantId) return false;
        if (filter.status && p.status !== filter.status) return false;
        if (filter.paymentMethod && p.paymentMethod !== filter.paymentMethod) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((p) => ({ ...p }));
  }

  async recordUpiReference(input: {
    restaurantId: string;
    paymentId: string;
    upiReferenceNumber: string;
  }): Promise<PaymentRecord> {
    const payment = this.store.payments.get(input.paymentId);
    if (!payment || payment.restaurantId !== input.restaurantId) {
      throw new Error("Payment not found");
    }
    payment.upiReferenceNumber = input.upiReferenceNumber;
    payment.status = "AWAITING_VERIFICATION";
    payment.updatedAt = new Date();
    this.store.paymentTransactions.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      paymentId: payment.id,
      transactionType: "MANUAL_VERIFICATION",
      status: "PENDING",
      amountPaise: payment.amountPaise,
      providerTransactionId: input.upiReferenceNumber,
      idempotencyKey: null,
    });
    return { ...payment };
  }

  async hasWebhookTransaction(
    restaurantId: string,
    providerTransactionId: string
  ): Promise<boolean> {
    return this.store.paymentTransactions.some(
      (t) =>
        t.restaurantId === restaurantId &&
        t.transactionType === "WEBHOOK" &&
        t.providerTransactionId === providerTransactionId
    );
  }

  async confirmPaymentAndAllocateToken(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    restaurantTimezone: string;
    settings: RestaurantSettingsRecord;
    actorType: OrderActorType;
    verifiedByUserId: string | null;
    providerPaymentId: string | null;
    transactionType: PaymentTransactionType;
    providerTransactionId: string | null;
    idempotencyKey: string | null;
    rawPayload: Record<string, unknown>;
    reason: string | null;
  }) {
    const payment = this.store.payments.get(input.paymentId);
    const order = this.store.orders.get(input.orderId);
    if (
      !payment ||
      !order ||
      payment.restaurantId !== input.restaurantId ||
      order.restaurantId !== input.restaurantId
    ) {
      throw new Error("Payment or order not found");
    }

    if (payment.status === "VERIFIED" && order.tokenNumber !== null) {
      return {
        order: this.cloneOrder(order),
        payment: { ...payment },
        alreadyVerified: true,
      };
    }

    const now = new Date();
    if (order.tokenNumber === null) {
      const allocated = await this.tokenService.allocateNextToken(
        {
          incrementDailyCounter: async (restId, bDate) => {
            const key = `${restId}:${bDate}`;
            const next = (this.store.dailyTokenCounters.get(key) ?? 0) + 1;
            this.store.dailyTokenCounters.set(key, next);
            return next;
          },
        },
        {
          restaurantId: input.restaurantId,
          timezone: input.restaurantTimezone,
          tokenPrefix: input.settings.tokenPrefix,
          now,
        }
      );

      order.tokenNumber = allocated.tokenNumber;
      order.tokenDisplay = allocated.tokenDisplay;
      order.businessDate = allocated.businessDate;
    }

    payment.status = "VERIFIED";
    payment.verifiedByUserId = input.verifiedByUserId;
    payment.verifiedAt = now;
    if (input.providerPaymentId) {
      payment.providerPaymentId = input.providerPaymentId;
    }
    payment.updatedAt = now;

    this.store.paymentTransactions.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      paymentId: payment.id,
      transactionType: input.transactionType,
      status: "SUCCEEDED",
      amountPaise: payment.amountPaise,
      providerTransactionId: input.providerTransactionId,
      idempotencyKey: input.idempotencyKey,
    });

    const fromStatus = order.status;
    order.status = "CONFIRMED";
    order.confirmedAt = now;
    order.updatedAt = now;
    order.statusHistory.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      orderId: order.id,
      fromStatus,
      toStatus: "CONFIRMED",
      actorType: input.actorType,
      changedByUserId: input.verifiedByUserId,
      reason: input.reason ?? "Payment verified and token allocated",
      metadata: {
        tokenNumber: order.tokenNumber,
        tokenDisplay: order.tokenDisplay,
      },
      createdAt: now,
    });

    return {
      order: this.cloneOrder(order),
      payment: { ...payment },
      alreadyVerified: false,
    };
  }

  async failPayment(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    actorType: OrderActorType;
    changedByUserId: string | null;
    failureReason: string;
    transactionType: PaymentTransactionType;
    providerTransactionId: string | null;
    idempotencyKey: string | null;
    rawPayload: Record<string, unknown>;
  }) {
    const payment = this.store.payments.get(input.paymentId);
    const order = this.store.orders.get(input.orderId);
    if (!payment || !order || payment.restaurantId !== input.restaurantId) {
      throw new Error("Payment or order not found");
    }

    if (payment.status === "VERIFIED" || payment.status === "FAILED") {
      return {
        order: this.cloneOrder(order),
        payment: { ...payment },
        alreadyFinalized: true,
      };
    }

    const now = new Date();
    payment.status = "FAILED";
    payment.failureReason = input.failureReason;
    payment.updatedAt = now;

    this.store.paymentTransactions.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      paymentId: payment.id,
      transactionType: input.transactionType,
      status: "FAILED",
      amountPaise: payment.amountPaise,
      providerTransactionId: input.providerTransactionId,
      idempotencyKey: input.idempotencyKey,
    });

    if (order.status === "PAYMENT_PENDING") {
      order.status = "PAYMENT_FAILED";
      order.updatedAt = now;
      order.statusHistory.push({
        id: crypto.randomUUID(),
        restaurantId: input.restaurantId,
        orderId: order.id,
        fromStatus: "PAYMENT_PENDING",
        toStatus: "PAYMENT_FAILED",
        actorType: input.actorType,
        changedByUserId: input.changedByUserId,
        reason: input.failureReason,
        metadata: {},
        createdAt: now,
      });
    }

    return {
      order: this.cloneOrder(order),
      payment: { ...payment },
      alreadyFinalized: false,
    };
  }

  async updateRefundStatus(input: {
    restaurantId: string;
    paymentId: string;
    orderId: string;
    paymentStatus: "REFUND_PENDING" | "REFUNDED";
    orderFromStatus: OrderStatus;
    orderToStatus: "REFUND_PENDING" | "REFUNDED";
    performedByUserId: string;
    reason: string | null;
    providerTransactionId: string | null;
  }) {
    const payment = this.store.payments.get(input.paymentId);
    const order = this.store.orders.get(input.orderId);
    if (!payment || !order || payment.restaurantId !== input.restaurantId) {
      throw new Error("Payment or order not found");
    }

    const now = new Date();
    payment.status = input.paymentStatus;
    payment.updatedAt = now;

    this.store.paymentTransactions.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      paymentId: payment.id,
      transactionType: "REFUND",
      status: input.paymentStatus === "REFUNDED" ? "SUCCEEDED" : "PENDING",
      amountPaise: payment.amountPaise,
      providerTransactionId: input.providerTransactionId,
      idempotencyKey: null,
    });

    order.status = input.orderToStatus;
    order.updatedAt = now;
    order.statusHistory.push({
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      orderId: order.id,
      fromStatus: input.orderFromStatus,
      toStatus: input.orderToStatus,
      actorType: "STAFF",
      changedByUserId: input.performedByUserId,
      reason: input.reason ?? `Order moved to ${input.orderToStatus}`,
      metadata: {},
      createdAt: now,
    });

    return {
      order: this.cloneOrder(order),
      payment: { ...payment },
    };
  }
}

export class InMemoryOutboxRepository implements OutboxRepository {
  constructor(private readonly store: InMemoryDataStore) {}

  async enqueue(input: EnqueueOutboxEventInput): Promise<OutboxEventRecord> {
    const eventId = input.eventId ?? crypto.randomUUID();
    for (const existing of this.store.outboxEvents.values()) {
      if (existing.eventId === eventId) {
        return existing;
      }
    }

    const record: OutboxEventRecord = {
      id: crypto.randomUUID(),
      restaurantId: input.restaurantId,
      eventId,
      eventName: input.eventName,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      targetRooms: input.targetRooms,
      payload: input.payload,
      status: "PENDING",
      attempts: 0,
      lastError: null,
      publishedAt: null,
      createdAt: new Date(),
    };
    this.store.outboxEvents.set(record.id, record);
    return record;
  }

  async findPendingBatch(limit: number): Promise<OutboxEventRecord[]> {
    return Array.from(this.store.outboxEvents.values())
      .filter((e) => e.status === "PENDING" && e.attempts < 10)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
  }

  async markPublished(id: string): Promise<void> {
    const record = this.store.outboxEvents.get(id);
    if (record) {
      record.status = "PUBLISHED";
      record.publishedAt = new Date();
      record.lastError = null;
    }
  }

  async markAttemptFailed(
    id: string,
    error: string,
    maxAttempts: number
  ): Promise<void> {
    const record = this.store.outboxEvents.get(id);
    if (!record) return;
    record.attempts += 1;
    record.lastError = error;
    if (record.attempts >= maxAttempts) {
      record.status = "FAILED";
    }
  }
}
