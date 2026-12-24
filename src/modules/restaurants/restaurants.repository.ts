import { and, asc, eq, isNull } from "drizzle-orm";
import type { Database } from "../../db";
import { hashPassword } from "../auth/auth.crypto";
import { SYSTEM_ROLE_CODES } from "../rbac/rbac.constants";
import { roles } from "../rbac/rbac.schema";
import { restaurantStaff } from "../staff/staff.schema";
import { users } from "../users/users.schema";
import {
  restaurantOperatingHours,
  restaurants,
  restaurantSettings,
} from "./restaurants.schema";

export interface RestaurantRecord {
  id: string;
  name: string;
  slug: string;
  qrCodeToken: string;
  description: string | null;
  phone: string | null;
  email: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  countryCode: string;
  timezone: string;
  currency: string;
  gstNumber: string | null;
  fssaiLicenseNumber: string | null;
  logoUrl: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface RestaurantSettingsRecord {
  id: string;
  restaurantId: string;
  isAcceptingOrders: boolean;
  pauseReason: string | null;
  autoConfirmPaidOrders: boolean;
  allowStaticUpiQr: boolean;
  staticUpiVpa: string | null;
  staticUpiMerchantName: string | null;
  staticUpiQrImageUrl: string | null;
  allowOnlineGateway: boolean;
  onlineGatewayProvider: string | null;
  allowPayAtCounter: boolean;
  tokenPrefix: string;
  estimatedPrepMinutes: number;
  taxPercentageBasisPoints: number;
  packagingFeePaise: number;
}

export interface RestaurantOperatingHourRecord {
  id: string;
  restaurantId: string;
  dayOfWeek: number;
  isClosed: boolean;
  openTime: string;
  closeTime: string;
}

export interface RestaurantWithDetails extends RestaurantRecord {
  settings: RestaurantSettingsRecord | null;
  operatingHours: RestaurantOperatingHourRecord[];
}

export interface CreateRestaurantRepoInput {
  name: string;
  slug: string;
  qrCodeToken: string;
  description?: string | null;
  phone?: string | null;
  email?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  timezone: string;
  gstNumber?: string | null;
  fssaiLicenseNumber?: string | null;
  owner?: {
    email: string;
    fullName: string;
    password: string;
    phone?: string | null;
  };
}

export interface UpdateRestaurantRepoInput {
  name?: string;
  description?: string | null;
  phone?: string | null;
  email?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  timezone?: string;
  gstNumber?: string | null;
  fssaiLicenseNumber?: string | null;
  logoUrl?: string | null;
}

export interface UpdateRestaurantSettingsRepoInput {
  isAcceptingOrders?: boolean;
  pauseReason?: string | null;
  autoConfirmPaidOrders?: boolean;
  allowStaticUpiQr?: boolean;
  staticUpiVpa?: string | null;
  staticUpiMerchantName?: string | null;
  staticUpiQrImageUrl?: string | null;
  allowOnlineGateway?: boolean;
  onlineGatewayProvider?: string | null;
  allowPayAtCounter?: boolean;
  tokenPrefix?: string;
  estimatedPrepMinutes?: number;
  taxPercentageBasisPoints?: number;
  packagingFeePaise?: number;
}

export interface UpsertOperatingHourInput {
  dayOfWeek: number;
  isClosed: boolean;
  openTime: string;
  closeTime: string;
}

export interface RestaurantsRepository {
  findBySlug(slug: string): Promise<RestaurantRecord | null>;
  findPublicBySlugWithDetails(
    slug: string
  ): Promise<RestaurantWithDetails | null>;
  findByIdWithDetails(id: string): Promise<RestaurantWithDetails | null>;
  listAllActive(): Promise<RestaurantRecord[]>;
  listForUser(userId: string): Promise<
    Array<
      RestaurantRecord & {
        roleCode: string;
        roleName: string;
      }
    >
  >;
  createWithDefaults(
    input: CreateRestaurantRepoInput
  ): Promise<RestaurantWithDetails>;
  updateById(
    restaurantId: string,
    input: UpdateRestaurantRepoInput
  ): Promise<RestaurantRecord | null>;
  getSettingsByRestaurantId(
    restaurantId: string
  ): Promise<RestaurantSettingsRecord | null>;
  updateSettingsByRestaurantId(
    restaurantId: string,
    input: UpdateRestaurantSettingsRepoInput
  ): Promise<RestaurantSettingsRecord | null>;
  getOperatingHoursByRestaurantId(
    restaurantId: string
  ): Promise<RestaurantOperatingHourRecord[]>;
  replaceOperatingHours(
    restaurantId: string,
    hours: UpsertOperatingHourInput[]
  ): Promise<RestaurantOperatingHourRecord[]>;
}

export class DrizzleRestaurantsRepository implements RestaurantsRepository {
  constructor(private readonly db: Database) {}

  async findBySlug(slug: string): Promise<RestaurantRecord | null> {
    const [row] = await this.db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.slug, slug), isNull(restaurants.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async findPublicBySlugWithDetails(
    slug: string
  ): Promise<RestaurantWithDetails | null> {
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(
        and(
          eq(restaurants.slug, slug),
          eq(restaurants.isActive, true),
          isNull(restaurants.deletedAt)
        )
      )
      .limit(1);

    if (!restaurant) {
      return null;
    }

    return this.findByIdWithDetails(restaurant.id);
  }

  async findByIdWithDetails(
    id: string
  ): Promise<RestaurantWithDetails | null> {
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.id, id), isNull(restaurants.deletedAt)))
      .limit(1);

    if (!restaurant) {
      return null;
    }

    const [settings] = await this.db
      .select()
      .from(restaurantSettings)
      .where(eq(restaurantSettings.restaurantId, id))
      .limit(1);

    const operatingHours = await this.db
      .select()
      .from(restaurantOperatingHours)
      .where(eq(restaurantOperatingHours.restaurantId, id))
      .orderBy(asc(restaurantOperatingHours.dayOfWeek));

    return {
      ...restaurant,
      settings: settings ?? null,
      operatingHours,
    };
  }

  async listAllActive(): Promise<RestaurantRecord[]> {
    return this.db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.isActive, true), isNull(restaurants.deletedAt)))
      .orderBy(asc(restaurants.name));
  }

  async listForUser(userId: string): Promise<
    Array<
      RestaurantRecord & {
        roleCode: string;
        roleName: string;
      }
    >
  > {
    const rows = await this.db
      .select({
        restaurant: restaurants,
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
      )
      .orderBy(asc(restaurants.name));

    return rows.map((r) => ({
      ...r.restaurant,
      roleCode: r.roleCode,
      roleName: r.roleName,
    }));
  }

  async createWithDefaults(
    input: CreateRestaurantRepoInput
  ): Promise<RestaurantWithDetails> {
    const ownerPasswordHash = input.owner
      ? await hashPassword(input.owner.password)
      : null;

    return this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(restaurants)
        .values({
          name: input.name,
          slug: input.slug,
          qrCodeToken: input.qrCodeToken,
          description: input.description ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          addressLine1: input.addressLine1 ?? null,
          addressLine2: input.addressLine2 ?? null,
          city: input.city ?? null,
          state: input.state ?? null,
          postalCode: input.postalCode ?? null,
          timezone: input.timezone,
          gstNumber: input.gstNumber ?? null,
          fssaiLicenseNumber: input.fssaiLicenseNumber ?? null,
        })
        .returning();

      if (!created) {
        throw new Error("Failed to create restaurant");
      }

      const [settings] = await tx
        .insert(restaurantSettings)
        .values({
          restaurantId: created.id,
        })
        .returning();

      const defaultHours = Array.from({ length: 7 }, (_, dayOfWeek) => ({
        restaurantId: created.id,
        dayOfWeek,
        isClosed: false,
        openTime: "09:00:00",
        closeTime: "22:00:00",
      }));

      const operatingHours = await tx
        .insert(restaurantOperatingHours)
        .values(defaultHours)
        .returning();

      if (input.owner && ownerPasswordHash) {
        const normalizedEmail = input.owner.email.trim().toLowerCase();
        const [existingUser] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.email, normalizedEmail), isNull(users.deletedAt)))
          .limit(1);

        let ownerUserId = existingUser?.id;
        if (!ownerUserId) {
          const [createdUser] = await tx
            .insert(users)
            .values({
              email: normalizedEmail,
              fullName: input.owner.fullName,
              phone: input.owner.phone ?? null,
              passwordHash: ownerPasswordHash,
              isEmailVerified: true,
            })
            .returning({ id: users.id });
          ownerUserId = createdUser?.id;
        }

        const [ownerRole] = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(
            and(
              isNull(roles.restaurantId),
              eq(roles.code, SYSTEM_ROLE_CODES.RESTAURANT_OWNER)
            )
          )
          .limit(1);

        if (!ownerRole || !ownerUserId) {
          throw new Error(
            "RESTAURANT_OWNER system role must be seeded before creating a restaurant owner"
          );
        }

        await tx.insert(restaurantStaff).values({
          restaurantId: created.id,
          userId: ownerUserId,
          roleId: ownerRole.id,
          status: "ACTIVE",
          joinedAt: new Date(),
        });
      }

      return {
        ...created,
        settings: settings ?? null,
        operatingHours,
      };
    });
  }

  async updateById(
    restaurantId: string,
    input: UpdateRestaurantRepoInput
  ): Promise<RestaurantRecord | null> {
    const [updated] = await this.db
      .update(restaurants)
      .set(input)
      .where(and(eq(restaurants.id, restaurantId), isNull(restaurants.deletedAt)))
      .returning();

    return updated ?? null;
  }

  async getSettingsByRestaurantId(
    restaurantId: string
  ): Promise<RestaurantSettingsRecord | null> {
    const [settings] = await this.db
      .select()
      .from(restaurantSettings)
      .where(eq(restaurantSettings.restaurantId, restaurantId))
      .limit(1);
    return settings ?? null;
  }

  async updateSettingsByRestaurantId(
    restaurantId: string,
    input: UpdateRestaurantSettingsRepoInput
  ): Promise<RestaurantSettingsRecord | null> {
    const [updated] = await this.db
      .update(restaurantSettings)
      .set(input)
      .where(eq(restaurantSettings.restaurantId, restaurantId))
      .returning();
    return updated ?? null;
  }

  async getOperatingHoursByRestaurantId(
    restaurantId: string
  ): Promise<RestaurantOperatingHourRecord[]> {
    return this.db
      .select()
      .from(restaurantOperatingHours)
      .where(eq(restaurantOperatingHours.restaurantId, restaurantId))
      .orderBy(asc(restaurantOperatingHours.dayOfWeek));
  }

  async replaceOperatingHours(
    restaurantId: string,
    hours: UpsertOperatingHourInput[]
  ): Promise<RestaurantOperatingHourRecord[]> {
    return this.db.transaction(async (tx) => {
      for (const entry of hours) {
        await tx
          .insert(restaurantOperatingHours)
          .values({
            restaurantId,
            dayOfWeek: entry.dayOfWeek,
            isClosed: entry.isClosed,
            openTime: entry.openTime,
            closeTime: entry.closeTime,
          })
          .onConflictDoUpdate({
            target: [
              restaurantOperatingHours.restaurantId,
              restaurantOperatingHours.dayOfWeek,
            ],
            set: {
              isClosed: entry.isClosed,
              openTime: entry.openTime,
              closeTime: entry.closeTime,
            },
          });
      }

      return tx
        .select()
        .from(restaurantOperatingHours)
        .where(eq(restaurantOperatingHours.restaurantId, restaurantId))
        .orderBy(asc(restaurantOperatingHours.dayOfWeek));
    });
  }
}
