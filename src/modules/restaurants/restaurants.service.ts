import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../common/errors/app-error";
import { isValidTimeZone } from "../../common/utils/timezone";
import type { OrderRealtimeEmitter } from "../../realtime/order-events";
import { generateOpaqueToken } from "../auth/auth.crypto";
import type { AuthenticatedUser, TenantContext } from "../auth/auth.types";
import { assertPermission, assertTenantScope } from "../auth/tenant-guard";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type {
  RestaurantsRepository,
  UpdateRestaurantRepoInput,
  UpdateRestaurantSettingsRepoInput,
  UpsertOperatingHourInput,
} from "./restaurants.repository";

export interface CreateRestaurantInput {
  name: string;
  slug: string;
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
  owner?: {
    email: string;
    fullName: string;
    password: string;
    phone?: string | null;
  };
}

export class RestaurantsService {
  constructor(
    private readonly restaurantsRepo: RestaurantsRepository,
    private readonly realtime?: OrderRealtimeEmitter
  ) {}

  async createRestaurant(
    actor: AuthenticatedUser,
    input: CreateRestaurantInput
  ) {
    if (!actor.isPlatformAdmin) {
      throw new ForbiddenError("Only platform super admins can create restaurants");
    }

    const existingSlug = await this.restaurantsRepo.findBySlug(input.slug);
    if (existingSlug) {
      throw new ConflictError("A restaurant with this slug already exists");
    }

    return this.restaurantsRepo.createWithDefaults({
      ...input,
      timezone: input.timezone ?? "Asia/Kolkata",
      qrCodeToken: generateOpaqueToken(16),
    });
  }

  async listRestaurants(actor: AuthenticatedUser) {
    if (actor.isPlatformAdmin) {
      return this.restaurantsRepo.listAllActive();
    }
    return this.restaurantsRepo.listForUser(actor.userId);
  }

  async getRestaurantById(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.RESTAURANTS_READ);

    const restaurant =
      await this.restaurantsRepo.findByIdWithDetails(tenant.restaurantId);
    if (!restaurant) {
      throw new NotFoundError("Restaurant not found");
    }

    return restaurant;
  }

  async updateRestaurant(
    tenant: TenantContext,
    restaurantId: string,
    input: UpdateRestaurantRepoInput
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.RESTAURANTS_UPDATE);

    if (input.timezone && !isValidTimeZone(input.timezone)) {
      throw new BadRequestError(`Invalid IANA timezone: ${input.timezone}`);
    }

    const updated = await this.restaurantsRepo.updateById(
      tenant.restaurantId,
      input
    );
    if (!updated) {
      throw new NotFoundError("Restaurant not found");
    }

    return updated;
  }

  async getSettings(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.SETTINGS_READ);

    const settings =
      await this.restaurantsRepo.getSettingsByRestaurantId(tenant.restaurantId);
    if (!settings) {
      throw new NotFoundError("Restaurant settings not found");
    }
    return settings;
  }

  async updateSettings(
    tenant: TenantContext,
    restaurantId: string,
    input: UpdateRestaurantSettingsRepoInput
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.SETTINGS_WRITE);

    const current =
      await this.restaurantsRepo.getSettingsByRestaurantId(tenant.restaurantId);
    if (!current) {
      throw new NotFoundError("Restaurant settings not found");
    }

    const nextAllowUpi = input.allowStaticUpiQr ?? current.allowStaticUpiQr;
    const nextVpa =
      input.staticUpiVpa !== undefined
        ? input.staticUpiVpa
        : current.staticUpiVpa;
    const nextQrUrl =
      input.staticUpiQrImageUrl !== undefined
        ? input.staticUpiQrImageUrl
        : current.staticUpiQrImageUrl;

    if (nextAllowUpi && !nextVpa && !nextQrUrl) {
      throw new BadRequestError(
        "Enabling Static UPI QR requires a UPI VPA or QR image URL"
      );
    }

    const updated = await this.restaurantsRepo.updateSettingsByRestaurantId(
      tenant.restaurantId,
      input
    );
    if (!updated) {
      throw new NotFoundError("Restaurant settings not found");
    }
    if (this.realtime && input.isAcceptingOrders !== undefined) {
      await this.realtime.emitRestaurantAvailabilityUpdated({
        restaurantId: tenant.restaurantId,
        isAcceptingOrders: updated.isAcceptingOrders,
        pauseReason: updated.pauseReason,
        reason: "SETTINGS_UPDATED",
        updatedAt: new Date().toISOString(),
      });
    }
    return updated;
  }

  async getOperatingHours(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.RESTAURANTS_READ);

    return this.restaurantsRepo.getOperatingHoursByRestaurantId(
      tenant.restaurantId
    );
  }

  async updateOperatingHours(
    tenant: TenantContext,
    restaurantId: string,
    hours: UpsertOperatingHourInput[]
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.SETTINGS_WRITE);

    const seenDays = new Set<number>();
    for (const entry of hours) {
      if (seenDays.has(entry.dayOfWeek)) {
        throw new BadRequestError(
          `Duplicate dayOfWeek entry: ${entry.dayOfWeek}`
        );
      }
      seenDays.add(entry.dayOfWeek);

      if (!entry.isClosed && entry.openTime >= entry.closeTime) {
        throw new BadRequestError(
          `openTime must be earlier than closeTime for dayOfWeek ${entry.dayOfWeek}`
        );
      }
    }

    return this.restaurantsRepo.replaceOperatingHours(
      tenant.restaurantId,
      hours
    );
  }

  async pauseOrders(
    tenant: TenantContext,
    restaurantId: string,
    reason?: string | null
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_PAUSE);

    const updated = await this.restaurantsRepo.updateSettingsByRestaurantId(
      tenant.restaurantId,
      {
        isAcceptingOrders: false,
        pauseReason: reason ?? "Temporarily paused by restaurant",
      }
    );
    if (!updated) {
      throw new NotFoundError("Restaurant settings not found");
    }
    if (this.realtime) {
      await this.realtime.emitRestaurantAvailabilityUpdated({
        restaurantId: tenant.restaurantId,
        isAcceptingOrders: updated.isAcceptingOrders,
        pauseReason: updated.pauseReason,
        reason: "ORDER_PAUSE_CHANGED",
        updatedAt: new Date().toISOString(),
      });
    }
    return updated;
  }

  async resumeOrders(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.ORDERS_PAUSE);

    const updated = await this.restaurantsRepo.updateSettingsByRestaurantId(
      tenant.restaurantId,
      {
        isAcceptingOrders: true,
        pauseReason: null,
      }
    );
    if (!updated) {
      throw new NotFoundError("Restaurant settings not found");
    }
    if (this.realtime) {
      await this.realtime.emitRestaurantAvailabilityUpdated({
        restaurantId: tenant.restaurantId,
        isAcceptingOrders: updated.isAcceptingOrders,
        pauseReason: updated.pauseReason,
        reason: "ORDER_PAUSE_CHANGED",
        updatedAt: new Date().toISOString(),
      });
    }
    return updated;
  }
}
