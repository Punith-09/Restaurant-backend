import crypto from "node:crypto";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../db";
import { passwordResetTokens, userSessions } from "./auth.schema";
import type { TenantMembership } from "./auth.types";
import { permissions, rolePermissions, roles } from "../rbac/rbac.schema";
import { restaurants } from "../restaurants/restaurants.schema";
import { restaurantStaff } from "../staff/staff.schema";
import { users } from "../users/users.schema";

export interface UserRecord {
  id: string;
  email: string;
  phone: string | null;
  fullName: string;
  passwordHash: string;
  isEmailVerified: boolean;
  isPlatformAdmin: boolean;
  isActive: boolean;
  lastLoginAt: Date | null;
  deletedAt: Date | null;
}

export interface SessionRecord {
  id: string;
  userId: string;
  refreshTokenHash: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
}

export interface PasswordResetTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface ActiveSessionContext {
  user: UserRecord;
  session: SessionRecord;
}

export interface RestaurantBasicRecord {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
}

export interface AuthRepository {
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(userId: string): Promise<UserRecord | null>;
  updateUserLastLogin(userId: string, at: Date): Promise<void>;
  updateUserPassword(userId: string, passwordHash: string): Promise<void>;

  createSession(input: {
    id?: string;
    userId: string;
    refreshTokenHash: string;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: Date;
  }): Promise<SessionRecord>;
  findSessionById(sessionId: string): Promise<SessionRecord | null>;
  findActiveSessionContext(
    sessionId: string,
    userId: string
  ): Promise<ActiveSessionContext | null>;
  rotateSessionRefreshToken(
    sessionId: string,
    newRefreshTokenHash: string,
    expiresAt: Date,
    lastUsedAt: Date
  ): Promise<void>;
  revokeSession(sessionId: string, reason: string): Promise<void>;
  revokeAllUserSessions(
    userId: string,
    reason: string,
    exceptSessionId?: string
  ): Promise<void>;

  invalidateUnusedPasswordResetTokens(userId: string): Promise<void>;
  createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    requestedIp: string | null;
  }): Promise<PasswordResetTokenRecord>;
  findValidPasswordResetToken(
    tokenHash: string
  ): Promise<PasswordResetTokenRecord | null>;
  markPasswordResetTokenUsed(tokenId: string): Promise<void>;

  getUserMemberships(userId: string): Promise<TenantMembership[]>;
  findTenantMembership(
    userId: string,
    restaurantId: string
  ): Promise<TenantMembership | null>;
  findActiveRestaurantById(
    restaurantId: string
  ): Promise<RestaurantBasicRecord | null>;
}

export class DrizzleAuthRepository implements AuthRepository {
  constructor(private readonly db: Database) {}

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.email, normalized), isNull(users.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async updateUserLastLogin(userId: string, at: Date): Promise<void> {
    await this.db
      .update(users)
      .set({ lastLoginAt: at })
      .where(eq(users.id, userId));
  }

  async updateUserPassword(
    userId: string,
    passwordHash: string
  ): Promise<void> {
    await this.db
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, userId));
  }

  async createSession(input: {
    id?: string;
    userId: string;
    refreshTokenHash: string;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: Date;
  }): Promise<SessionRecord> {
    const sessionId = input.id ?? crypto.randomUUID();
    const [row] = await this.db
      .insert(userSessions)
      .values({
        id: sessionId,
        userId: input.userId,
        refreshTokenHash: input.refreshTokenHash,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
        expiresAt: input.expiresAt,
      })
      .returning();

    if (!row) {
      throw new Error("Failed to persist user session");
    }
    return row;
  }

  async findSessionById(sessionId: string): Promise<SessionRecord | null> {
    const [row] = await this.db
      .select()
      .from(userSessions)
      .where(eq(userSessions.id, sessionId))
      .limit(1);
    return row ?? null;
  }

  async findActiveSessionContext(
    sessionId: string,
    userId: string
  ): Promise<ActiveSessionContext | null> {
    const now = new Date();
    const [row] = await this.db
      .select({
        user: users,
        session: userSessions,
      })
      .from(userSessions)
      .innerJoin(users, eq(userSessions.userId, users.id))
      .where(
        and(
          eq(userSessions.id, sessionId),
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, now),
          eq(users.isActive, true),
          isNull(users.deletedAt)
        )
      )
      .limit(1);

    return row ?? null;
  }

  async rotateSessionRefreshToken(
    sessionId: string,
    newRefreshTokenHash: string,
    expiresAt: Date,
    lastUsedAt: Date
  ): Promise<void> {
    await this.db
      .update(userSessions)
      .set({
        refreshTokenHash: newRefreshTokenHash,
        expiresAt,
        lastUsedAt,
      })
      .where(eq(userSessions.id, sessionId));
  }

  async revokeSession(sessionId: string, reason: string): Promise<void> {
    await this.db
      .update(userSessions)
      .set({
        revokedAt: new Date(),
        revokedReason: reason,
      })
      .where(and(eq(userSessions.id, sessionId), isNull(userSessions.revokedAt)));
  }

  async revokeAllUserSessions(
    userId: string,
    reason: string,
    exceptSessionId?: string
  ): Promise<void> {
    const rows = await this.db
      .select({ id: userSessions.id })
      .from(userSessions)
      .where(
        and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt))
      );

    const targetIds = rows
      .map((r) => r.id)
      .filter((id) => id !== exceptSessionId);

    if (targetIds.length === 0) {
      return;
    }

    await this.db
      .update(userSessions)
      .set({
        revokedAt: new Date(),
        revokedReason: reason,
      })
      .where(inArray(userSessions.id, targetIds));
  }

  async invalidateUnusedPasswordResetTokens(userId: string): Promise<void> {
    await this.db
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(passwordResetTokens.userId, userId),
          isNull(passwordResetTokens.usedAt)
        )
      );
  }

  async createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    requestedIp: string | null;
  }): Promise<PasswordResetTokenRecord> {
    const [row] = await this.db
      .insert(passwordResetTokens)
      .values({
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        requestedIp: input.requestedIp,
      })
      .returning();

    if (!row) {
      throw new Error("Failed to create password reset token");
    }
    return row;
  }

  async findValidPasswordResetToken(
    tokenHash: string
  ): Promise<PasswordResetTokenRecord | null> {
    const now = new Date();
    const [row] = await this.db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, now)
        )
      )
      .limit(1);

    return row ?? null;
  }

  async markPasswordResetTokenUsed(tokenId: string): Promise<void> {
    await this.db
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(eq(passwordResetTokens.id, tokenId));
  }

  private async loadPermissionsByRoleIds(
    roleIds: string[]
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (roleIds.length === 0) {
      return result;
    }

    const rows = await this.db
      .select({
        roleId: rolePermissions.roleId,
        code: permissions.code,
      })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(inArray(rolePermissions.roleId, roleIds));

    for (const row of rows) {
      const existing = result.get(row.roleId) ?? [];
      existing.push(row.code);
      result.set(row.roleId, existing);
    }

    return result;
  }

  async getUserMemberships(userId: string): Promise<TenantMembership[]> {
    const rows = await this.db
      .select({
        staffId: restaurantStaff.id,
        restaurantId: restaurants.id,
        restaurantName: restaurants.name,
        restaurantSlug: restaurants.slug,
        roleId: roles.id,
        roleCode: roles.code,
        roleName: roles.name,
      })
      .from(restaurantStaff)
      .innerJoin(restaurants, eq(restaurantStaff.restaurantId, restaurants.id))
      .innerJoin(roles, eq(restaurantStaff.roleId, roles.id))
      .where(
        and(
          eq(restaurantStaff.userId, userId),
          eq(restaurantStaff.status, "ACTIVE"),
          eq(restaurants.isActive, true),
          isNull(restaurants.deletedAt)
        )
      );

    const roleIds = Array.from(new Set(rows.map((r) => r.roleId)));
    const permsByRole = await this.loadPermissionsByRoleIds(roleIds);

    return rows.map((row) => ({
      ...row,
      permissions: permsByRole.get(row.roleId) ?? [],
    }));
  }

  async findTenantMembership(
    userId: string,
    restaurantId: string
  ): Promise<TenantMembership | null> {
    const [row] = await this.db
      .select({
        staffId: restaurantStaff.id,
        restaurantId: restaurants.id,
        restaurantName: restaurants.name,
        restaurantSlug: restaurants.slug,
        roleId: roles.id,
        roleCode: roles.code,
        roleName: roles.name,
      })
      .from(restaurantStaff)
      .innerJoin(restaurants, eq(restaurantStaff.restaurantId, restaurants.id))
      .innerJoin(roles, eq(restaurantStaff.roleId, roles.id))
      .where(
        and(
          eq(restaurantStaff.userId, userId),
          eq(restaurantStaff.restaurantId, restaurantId),
          eq(restaurantStaff.status, "ACTIVE"),
          eq(restaurants.isActive, true),
          isNull(restaurants.deletedAt)
        )
      )
      .limit(1);

    if (!row) {
      return null;
    }

    const permsByRole = await this.loadPermissionsByRoleIds([row.roleId]);
    return {
      ...row,
      permissions: permsByRole.get(row.roleId) ?? [],
    };
  }

  async findActiveRestaurantById(
    restaurantId: string
  ): Promise<RestaurantBasicRecord | null> {
    const [row] = await this.db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        slug: restaurants.slug,
        isActive: restaurants.isActive,
      })
      .from(restaurants)
      .where(
        and(
          eq(restaurants.id, restaurantId),
          eq(restaurants.isActive, true),
          isNull(restaurants.deletedAt)
        )
      )
      .limit(1);

    return row ?? null;
  }
}
