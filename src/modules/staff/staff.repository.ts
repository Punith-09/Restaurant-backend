import { and, asc, eq, isNull, or } from "drizzle-orm";
import type { Database } from "../../db";
import { roles } from "../rbac/rbac.schema";
import { users } from "../users/users.schema";
import { restaurantStaff } from "./staff.schema";

export type StaffStatus = "ACTIVE" | "INVITED" | "SUSPENDED";

export interface StaffMemberView {
  id: string;
  restaurantId: string;
  userId: string;
  email: string;
  fullName: string;
  phone: string | null;
  roleId: string;
  roleCode: string;
  roleName: string;
  status: StaffStatus;
  joinedAt: Date | null;
  createdAt: Date;
}

export interface RoleLookupRecord {
  id: string;
  restaurantId: string | null;
  code: string;
  name: string;
  isSystem: boolean;
}

export interface StaffRepository {
  listByRestaurant(restaurantId: string): Promise<StaffMemberView[]>;
  findStaffByIdInRestaurant(
    restaurantId: string,
    staffId: string
  ): Promise<StaffMemberView | null>;
  findStaffByUserInRestaurant(
    restaurantId: string,
    userId: string
  ): Promise<StaffMemberView | null>;
  countActiveOwners(restaurantId: string): Promise<number>;
  findRoleForRestaurant(
    restaurantId: string,
    identifier: { roleId?: string; roleCode?: string }
  ): Promise<RoleLookupRecord | null>;
  findUserByEmail(email: string): Promise<{
    id: string;
    email: string;
    fullName: string;
    phone: string | null;
  } | null>;
  createUser(input: {
    email: string;
    fullName: string;
    phone?: string | null;
    passwordHash: string;
  }): Promise<{ id: string }>;
  createStaffMember(input: {
    restaurantId: string;
    userId: string;
    roleId: string;
    status: StaffStatus;
    invitedByUserId: string;
  }): Promise<string>;
  updateStaffMember(
    restaurantId: string,
    staffId: string,
    input: { roleId?: string; status?: StaffStatus }
  ): Promise<void>;
  deleteStaffMember(restaurantId: string, staffId: string): Promise<void>;
}

export class DrizzleStaffRepository implements StaffRepository {
  constructor(private readonly db: Database) {}

  async listByRestaurant(restaurantId: string): Promise<StaffMemberView[]> {
    const rows = await this.db
      .select({
        id: restaurantStaff.id,
        restaurantId: restaurantStaff.restaurantId,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        roleId: roles.id,
        roleCode: roles.code,
        roleName: roles.name,
        status: restaurantStaff.status,
        joinedAt: restaurantStaff.joinedAt,
        createdAt: restaurantStaff.createdAt,
      })
      .from(restaurantStaff)
      .innerJoin(users, eq(restaurantStaff.userId, users.id))
      .innerJoin(roles, eq(restaurantStaff.roleId, roles.id))
      .where(
        and(
          eq(restaurantStaff.restaurantId, restaurantId),
          isNull(users.deletedAt)
        )
      )
      .orderBy(asc(users.fullName));

    return rows;
  }

  async findStaffByIdInRestaurant(
    restaurantId: string,
    staffId: string
  ): Promise<StaffMemberView | null> {
    const [row] = await this.db
      .select({
        id: restaurantStaff.id,
        restaurantId: restaurantStaff.restaurantId,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        roleId: roles.id,
        roleCode: roles.code,
        roleName: roles.name,
        status: restaurantStaff.status,
        joinedAt: restaurantStaff.joinedAt,
        createdAt: restaurantStaff.createdAt,
      })
      .from(restaurantStaff)
      .innerJoin(users, eq(restaurantStaff.userId, users.id))
      .innerJoin(roles, eq(restaurantStaff.roleId, roles.id))
      .where(
        and(
          eq(restaurantStaff.id, staffId),
          eq(restaurantStaff.restaurantId, restaurantId),
          isNull(users.deletedAt)
        )
      )
      .limit(1);

    return row ?? null;
  }

  async findStaffByUserInRestaurant(
    restaurantId: string,
    userId: string
  ): Promise<StaffMemberView | null> {
    const [row] = await this.db
      .select({
        id: restaurantStaff.id,
        restaurantId: restaurantStaff.restaurantId,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        roleId: roles.id,
        roleCode: roles.code,
        roleName: roles.name,
        status: restaurantStaff.status,
        joinedAt: restaurantStaff.joinedAt,
        createdAt: restaurantStaff.createdAt,
      })
      .from(restaurantStaff)
      .innerJoin(users, eq(restaurantStaff.userId, users.id))
      .innerJoin(roles, eq(restaurantStaff.roleId, roles.id))
      .where(
        and(
          eq(restaurantStaff.restaurantId, restaurantId),
          eq(restaurantStaff.userId, userId),
          isNull(users.deletedAt)
        )
      )
      .limit(1);

    return row ?? null;
  }

  async countActiveOwners(restaurantId: string): Promise<number> {
    const rows = await this.db
      .select({ id: restaurantStaff.id })
      .from(restaurantStaff)
      .innerJoin(roles, eq(restaurantStaff.roleId, roles.id))
      .where(
        and(
          eq(restaurantStaff.restaurantId, restaurantId),
          eq(restaurantStaff.status, "ACTIVE"),
          eq(roles.code, "RESTAURANT_OWNER")
        )
      );
    return rows.length;
  }

  async findRoleForRestaurant(
    restaurantId: string,
    identifier: { roleId?: string; roleCode?: string }
  ): Promise<RoleLookupRecord | null> {
    const tenantScope = or(
      isNull(roles.restaurantId),
      eq(roles.restaurantId, restaurantId)
    );

    if (identifier.roleId) {
      const [row] = await this.db
        .select({
          id: roles.id,
          restaurantId: roles.restaurantId,
          code: roles.code,
          name: roles.name,
          isSystem: roles.isSystem,
        })
        .from(roles)
        .where(and(eq(roles.id, identifier.roleId), tenantScope))
        .limit(1);
      return row ?? null;
    }

    if (identifier.roleCode) {
      const [row] = await this.db
        .select({
          id: roles.id,
          restaurantId: roles.restaurantId,
          code: roles.code,
          name: roles.name,
          isSystem: roles.isSystem,
        })
        .from(roles)
        .where(and(eq(roles.code, identifier.roleCode), tenantScope))
        .limit(1);
      return row ?? null;
    }

    return null;
  }

  async findUserByEmail(email: string) {
    const normalized = email.trim().toLowerCase();
    const [row] = await this.db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
      })
      .from(users)
      .where(and(eq(users.email, normalized), isNull(users.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async createUser(input: {
    email: string;
    fullName: string;
    phone?: string | null;
    passwordHash: string;
  }): Promise<{ id: string }> {
    const [row] = await this.db
      .insert(users)
      .values({
        email: input.email.trim().toLowerCase(),
        fullName: input.fullName,
        phone: input.phone ?? null,
        passwordHash: input.passwordHash,
      })
      .returning({ id: users.id });

    if (!row) {
      throw new Error("Failed to create staff user");
    }
    return row;
  }

  async createStaffMember(input: {
    restaurantId: string;
    userId: string;
    roleId: string;
    status: StaffStatus;
    invitedByUserId: string;
  }): Promise<string> {
    const [row] = await this.db
      .insert(restaurantStaff)
      .values({
        restaurantId: input.restaurantId,
        userId: input.userId,
        roleId: input.roleId,
        status: input.status,
        invitedByUserId: input.invitedByUserId,
        joinedAt: input.status === "ACTIVE" ? new Date() : null,
      })
      .returning({ id: restaurantStaff.id });

    if (!row) {
      throw new Error("Failed to create staff assignment");
    }
    return row.id;
  }

  async updateStaffMember(
    restaurantId: string,
    staffId: string,
    input: { roleId?: string; status?: StaffStatus }
  ): Promise<void> {
    await this.db
      .update(restaurantStaff)
      .set(input)
      .where(
        and(
          eq(restaurantStaff.id, staffId),
          eq(restaurantStaff.restaurantId, restaurantId)
        )
      );
  }

  async deleteStaffMember(
    restaurantId: string,
    staffId: string
  ): Promise<void> {
    await this.db
      .delete(restaurantStaff)
      .where(
        and(
          eq(restaurantStaff.id, staffId),
          eq(restaurantStaff.restaurantId, restaurantId)
        )
      );
  }
}
