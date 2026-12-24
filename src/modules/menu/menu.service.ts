import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../../common/errors/app-error";
import type { OrderRealtimeEmitter } from "../../realtime/order-events";
import type { TenantContext } from "../auth/auth.types";
import { assertPermission, assertTenantScope } from "../auth/tenant-guard";
import { PERMISSIONS } from "../rbac/rbac.constants";
import type {
  FoodType,
  MenuItemFilter,
  MenuRepository,
  VariantSelectionType,
} from "./menu.repository";

export class MenuService {
  constructor(
    private readonly menuRepo: MenuRepository,
    private readonly realtime?: OrderRealtimeEmitter
  ) {}

  async listCategories(tenant: TenantContext, restaurantId: string) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_READ);
    return this.menuRepo.listCategories(tenant.restaurantId, false);
  }

  async createCategory(
    tenant: TenantContext,
    restaurantId: string,
    input: {
      name: string;
      description?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const existing = await this.menuRepo.findCategoryByName(
      tenant.restaurantId,
      input.name.trim()
    );
    if (existing) {
      throw new ConflictError("A category with this name already exists");
    }

    return this.menuRepo.createCategory({
      restaurantId: tenant.restaurantId,
      name: input.name.trim(),
      description: input.description ?? null,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
    });
  }

  async updateCategory(
    tenant: TenantContext,
    restaurantId: string,
    categoryId: string,
    input: {
      name?: string;
      description?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const existing = await this.menuRepo.findCategoryById(
      tenant.restaurantId,
      categoryId
    );
    if (!existing) {
      throw new NotFoundError("Category not found");
    }

    if (input.name && input.name.trim() !== existing.name) {
      const duplicate = await this.menuRepo.findCategoryByName(
        tenant.restaurantId,
        input.name.trim()
      );
      if (duplicate) {
        throw new ConflictError("A category with this name already exists");
      }
    }

    const updated = await this.menuRepo.updateCategory(
      tenant.restaurantId,
      categoryId,
      {
        ...input,
        ...(input.name ? { name: input.name.trim() } : {}),
      }
    );
    if (!updated) {
      throw new NotFoundError("Category not found");
    }
    return updated;
  }

  async deleteCategory(
    tenant: TenantContext,
    restaurantId: string,
    categoryId: string
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const existing = await this.menuRepo.findCategoryById(
      tenant.restaurantId,
      categoryId
    );
    if (!existing) {
      throw new NotFoundError("Category not found");
    }

    const itemCount = await this.menuRepo.countActiveItemsInCategory(
      tenant.restaurantId,
      categoryId
    );
    if (itemCount > 0) {
      throw new ConflictError(
        "Cannot delete a category that still contains menu items"
      );
    }

    await this.menuRepo.softDeleteCategory(tenant.restaurantId, categoryId);
  }

  async listMenuItems(
    tenant: TenantContext,
    restaurantId: string,
    filter: MenuItemFilter
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_READ);
    return this.menuRepo.listMenuItems(tenant.restaurantId, filter);
  }

  async getMenuItem(
    tenant: TenantContext,
    restaurantId: string,
    menuItemId: string
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_READ);

    const item = await this.menuRepo.findMenuItemById(
      tenant.restaurantId,
      menuItemId
    );
    if (!item) {
      throw new NotFoundError("Menu item not found");
    }
    return item;
  }

  async createMenuItem(
    tenant: TenantContext,
    restaurantId: string,
    input: {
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
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const category = await this.menuRepo.findCategoryById(
      tenant.restaurantId,
      input.categoryId
    );
    if (!category) {
      throw new NotFoundError("Target category not found in this restaurant");
    }

    return this.menuRepo.createMenuItem({
      ...input,
      restaurantId: tenant.restaurantId,
      name: input.name.trim(),
    });
  }

  async updateMenuItem(
    tenant: TenantContext,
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
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const existing = await this.menuRepo.findMenuItemById(
      tenant.restaurantId,
      menuItemId
    );
    if (!existing) {
      throw new NotFoundError("Menu item not found");
    }

    if (input.categoryId && input.categoryId !== existing.categoryId) {
      const category = await this.menuRepo.findCategoryById(
        tenant.restaurantId,
        input.categoryId
      );
      if (!category) {
        throw new NotFoundError("Target category not found in this restaurant");
      }
    }

    const updated = await this.menuRepo.updateMenuItem(
      tenant.restaurantId,
      menuItemId,
      {
        ...input,
        ...(input.name ? { name: input.name.trim() } : {}),
      }
    );
    if (!updated) {
      throw new NotFoundError("Menu item not found");
    }
    return updated;
  }

  async setMenuItemAvailability(
    tenant: TenantContext,
    restaurantId: string,
    menuItemId: string,
    isAvailable: boolean
  ) {
    const updated = await this.updateMenuItem(tenant, restaurantId, menuItemId, {
      isAvailable,
    });
    if (this.realtime) {
      await this.realtime.emitRestaurantAvailabilityUpdated({
        restaurantId: tenant.restaurantId,
        menuItemId: updated.id,
        isMenuItemAvailable: updated.isAvailable,
        reason: "MENU_AVAILABILITY_CHANGED",
        updatedAt: new Date().toISOString(),
      });
    }
    return updated;
  }

  async deleteMenuItem(
    tenant: TenantContext,
    restaurantId: string,
    menuItemId: string
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const existing = await this.menuRepo.findMenuItemById(
      tenant.restaurantId,
      menuItemId
    );
    if (!existing) {
      throw new NotFoundError("Menu item not found");
    }

    await this.menuRepo.softDeleteMenuItem(tenant.restaurantId, menuItemId);
  }

  async addVariant(
    tenant: TenantContext,
    restaurantId: string,
    menuItemId: string,
    input: {
      groupName?: string;
      selectionType?: VariantSelectionType;
      name: string;
      priceDeltaPaise?: number;
      isDefault?: boolean;
      isAvailable?: boolean;
      sortOrder?: number;
    }
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const item = await this.menuRepo.findMenuItemById(
      tenant.restaurantId,
      menuItemId
    );
    if (!item) {
      throw new NotFoundError("Menu item not found");
    }

    const delta = input.priceDeltaPaise ?? 0;
    if (item.basePricePaise + delta < 0) {
      throw new BadRequestError(
        "Variant price delta cannot result in a negative item price"
      );
    }

    return this.menuRepo.createVariant({
      restaurantId: tenant.restaurantId,
      menuItemId,
      groupName: input.groupName?.trim() || "Option",
      selectionType: input.selectionType ?? "SINGLE",
      name: input.name.trim(),
      priceDeltaPaise: delta,
      isDefault: input.isDefault ?? false,
      isAvailable: input.isAvailable ?? true,
      sortOrder: input.sortOrder ?? 0,
    });
  }

  async updateVariant(
    tenant: TenantContext,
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
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const item = await this.menuRepo.findMenuItemById(
      tenant.restaurantId,
      menuItemId
    );
    if (!item) {
      throw new NotFoundError("Menu item not found");
    }

    const existing = await this.menuRepo.findVariantById(
      tenant.restaurantId,
      menuItemId,
      variantId
    );
    if (!existing) {
      throw new NotFoundError("Menu item variant not found");
    }

    if (
      input.priceDeltaPaise !== undefined &&
      item.basePricePaise + input.priceDeltaPaise < 0
    ) {
      throw new BadRequestError(
        "Variant price delta cannot result in a negative item price"
      );
    }

    const updated = await this.menuRepo.updateVariant(
      tenant.restaurantId,
      menuItemId,
      variantId,
      {
        ...input,
        ...(input.name ? { name: input.name.trim() } : {}),
        ...(input.groupName ? { groupName: input.groupName.trim() } : {}),
      }
    );
    if (!updated) {
      throw new NotFoundError("Menu item variant not found");
    }
    return updated;
  }

  async deleteVariant(
    tenant: TenantContext,
    restaurantId: string,
    menuItemId: string,
    variantId: string
  ) {
    assertTenantScope(tenant, restaurantId);
    assertPermission(tenant, PERMISSIONS.MENU_WRITE);

    const existing = await this.menuRepo.findVariantById(
      tenant.restaurantId,
      menuItemId,
      variantId
    );
    if (!existing) {
      throw new NotFoundError("Menu item variant not found");
    }

    await this.menuRepo.softDeleteVariant(
      tenant.restaurantId,
      menuItemId,
      variantId
    );
  }

  async getPublicMenu(
    restaurantId: string,
    filter: Pick<MenuItemFilter, "q" | "categoryId" | "foodType">
  ) {
    const activeCategories = await this.menuRepo.listCategories(
      restaurantId,
      true
    );
    const activeCategoryIds = new Set(activeCategories.map((c) => c.id));

    const items = await this.menuRepo.listMenuItems(restaurantId, {
      ...filter,
      activeOnly: true,
    });

    const visibleItems = items.filter((item) =>
      activeCategoryIds.has(item.categoryId)
    );

    return {
      categories: activeCategories,
      items: visibleItems,
    };
  }
}
