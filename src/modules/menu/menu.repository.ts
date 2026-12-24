import { and, asc, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../../db";
import { categories, menuItems, menuItemVariants } from "./menu.schema";

export type FoodType = "VEG" | "NON_VEG" | "EGG" | "VEGAN";
export type VariantSelectionType = "SINGLE" | "MULTIPLE";

export interface CategoryRecord {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MenuItemVariantRecord {
  id: string;
  restaurantId: string;
  menuItemId: string;
  groupName: string;
  selectionType: VariantSelectionType;
  name: string;
  priceDeltaPaise: number;
  isDefault: boolean;
  isAvailable: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MenuItemRecord {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  foodType: FoodType;
  basePricePaise: number;
  isAvailable: boolean;
  isFeatured: boolean;
  sortOrder: number;
  prepTimeMinutes: number | null;
  createdAt: Date;
  updatedAt: Date;
  variants: MenuItemVariantRecord[];
}

export interface MenuItemFilter {
  q?: string;
  categoryId?: string;
  foodType?: FoodType;
  isAvailable?: boolean;
  isFeatured?: boolean;
  activeOnly?: boolean;
}

export interface MenuRepository {
  listCategories(
    restaurantId: string,
    activeOnly?: boolean
  ): Promise<CategoryRecord[]>;
  findCategoryById(
    restaurantId: string,
    categoryId: string
  ): Promise<CategoryRecord | null>;
  findCategoryByName(
    restaurantId: string,
    name: string
  ): Promise<CategoryRecord | null>;
  createCategory(input: {
    restaurantId: string;
    name: string;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  }): Promise<CategoryRecord>;
  updateCategory(
    restaurantId: string,
    categoryId: string,
    input: {
      name?: string;
      description?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    }
  ): Promise<CategoryRecord | null>;
  countActiveItemsInCategory(
    restaurantId: string,
    categoryId: string
  ): Promise<number>;
  softDeleteCategory(restaurantId: string, categoryId: string): Promise<void>;

  listMenuItems(
    restaurantId: string,
    filter?: MenuItemFilter
  ): Promise<MenuItemRecord[]>;
  findMenuItemById(
    restaurantId: string,
    menuItemId: string
  ): Promise<MenuItemRecord | null>;
  createMenuItem(input: {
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
  }): Promise<MenuItemRecord>;
  updateMenuItem(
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
  ): Promise<MenuItemRecord | null>;
  softDeleteMenuItem(restaurantId: string, menuItemId: string): Promise<void>;

  findVariantById(
    restaurantId: string,
    menuItemId: string,
    variantId: string
  ): Promise<MenuItemVariantRecord | null>;
  createVariant(input: {
    restaurantId: string;
    menuItemId: string;
    groupName: string;
    selectionType: VariantSelectionType;
    name: string;
    priceDeltaPaise: number;
    isDefault?: boolean;
    isAvailable?: boolean;
    sortOrder?: number;
  }): Promise<MenuItemVariantRecord>;
  updateVariant(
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
  ): Promise<MenuItemVariantRecord | null>;
  softDeleteVariant(
    restaurantId: string,
    menuItemId: string,
    variantId: string
  ): Promise<void>;
}

export class DrizzleMenuRepository implements MenuRepository {
  constructor(private readonly db: Database) {}

  async listCategories(
    restaurantId: string,
    activeOnly = false
  ): Promise<CategoryRecord[]> {
    const conditions = [
      eq(categories.restaurantId, restaurantId),
      isNull(categories.deletedAt),
    ];
    if (activeOnly) {
      conditions.push(eq(categories.isActive, true));
    }

    return this.db
      .select()
      .from(categories)
      .where(and(...conditions))
      .orderBy(asc(categories.sortOrder), asc(categories.name));
  }

  async findCategoryById(
    restaurantId: string,
    categoryId: string
  ): Promise<CategoryRecord | null> {
    const [row] = await this.db
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.restaurantId, restaurantId),
          isNull(categories.deletedAt)
        )
      )
      .limit(1);
    return row ?? null;
  }

  async findCategoryByName(
    restaurantId: string,
    name: string
  ): Promise<CategoryRecord | null> {
    const [row] = await this.db
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.restaurantId, restaurantId),
          eq(categories.name, name),
          isNull(categories.deletedAt)
        )
      )
      .limit(1);
    return row ?? null;
  }

  async createCategory(input: {
    restaurantId: string;
    name: string;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  }): Promise<CategoryRecord> {
    const [created] = await this.db
      .insert(categories)
      .values({
        restaurantId: input.restaurantId,
        name: input.name,
        description: input.description ?? null,
        sortOrder: input.sortOrder ?? 0,
        isActive: input.isActive ?? true,
      })
      .returning();

    if (!created) {
      throw new Error("Failed to create category");
    }
    return created;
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
    const [updated] = await this.db
      .update(categories)
      .set(input)
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.restaurantId, restaurantId),
          isNull(categories.deletedAt)
        )
      )
      .returning();
    return updated ?? null;
  }

  async countActiveItemsInCategory(
    restaurantId: string,
    categoryId: string
  ): Promise<number> {
    const rows = await this.db
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(
        and(
          eq(menuItems.restaurantId, restaurantId),
          eq(menuItems.categoryId, categoryId),
          isNull(menuItems.deletedAt)
        )
      );
    return rows.length;
  }

  async softDeleteCategory(
    restaurantId: string,
    categoryId: string
  ): Promise<void> {
    await this.db
      .update(categories)
      .set({ deletedAt: new Date(), isActive: false })
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.restaurantId, restaurantId),
          isNull(categories.deletedAt)
        )
      );
  }

  private async attachVariants(
    restaurantId: string,
    items: Array<typeof menuItems.$inferSelect>,
    availableOnly: boolean
  ): Promise<MenuItemRecord[]> {
    if (items.length === 0) {
      return [];
    }

    const itemIds = items.map((i) => i.id);
    const variantConditions = [
      eq(menuItemVariants.restaurantId, restaurantId),
      inArray(menuItemVariants.menuItemId, itemIds),
      isNull(menuItemVariants.deletedAt),
    ];
    if (availableOnly) {
      variantConditions.push(eq(menuItemVariants.isAvailable, true));
    }

    const variantRows = await this.db
      .select()
      .from(menuItemVariants)
      .where(and(...variantConditions))
      .orderBy(asc(menuItemVariants.sortOrder), asc(menuItemVariants.name));

    const variantsByItem = new Map<string, MenuItemVariantRecord[]>();
    for (const v of variantRows) {
      const list = variantsByItem.get(v.menuItemId) ?? [];
      list.push(v);
      variantsByItem.set(v.menuItemId, list);
    }

    return items.map((item) => ({
      ...item,
      variants: variantsByItem.get(item.id) ?? [],
    }));
  }

  async listMenuItems(
    restaurantId: string,
    filter: MenuItemFilter = {}
  ): Promise<MenuItemRecord[]> {
    const conditions = [
      eq(menuItems.restaurantId, restaurantId),
      isNull(menuItems.deletedAt),
    ];

    if (filter.categoryId) {
      conditions.push(eq(menuItems.categoryId, filter.categoryId));
    }
    if (filter.foodType) {
      conditions.push(eq(menuItems.foodType, filter.foodType));
    }
    if (filter.activeOnly) {
      conditions.push(eq(menuItems.isAvailable, true));
    } else if (filter.isAvailable !== undefined) {
      conditions.push(eq(menuItems.isAvailable, filter.isAvailable));
    }
    if (filter.isFeatured !== undefined) {
      conditions.push(eq(menuItems.isFeatured, filter.isFeatured));
    }
    if (filter.q && filter.q.trim().length > 0) {
      const pattern = `%${filter.q.trim()}%`;
      const searchCond = or(
        ilike(menuItems.name, pattern),
        ilike(menuItems.description, pattern)
      );
      if (searchCond) {
        conditions.push(searchCond);
      }
    }

    const rows = await this.db
      .select()
      .from(menuItems)
      .where(and(...conditions))
      .orderBy(asc(menuItems.sortOrder), asc(menuItems.name));

    return this.attachVariants(restaurantId, rows, Boolean(filter.activeOnly));
  }

  async findMenuItemById(
    restaurantId: string,
    menuItemId: string
  ): Promise<MenuItemRecord | null> {
    const [row] = await this.db
      .select()
      .from(menuItems)
      .where(
        and(
          eq(menuItems.id, menuItemId),
          eq(menuItems.restaurantId, restaurantId),
          isNull(menuItems.deletedAt)
        )
      )
      .limit(1);

    if (!row) {
      return null;
    }

    const hydrated = await this.attachVariants(restaurantId, [row], false);
    return hydrated[0] ?? null;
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
    const [created] = await this.db
      .insert(menuItems)
      .values({
        restaurantId: input.restaurantId,
        categoryId: input.categoryId,
        name: input.name,
        description: input.description ?? null,
        imageUrl: input.imageUrl ?? null,
        foodType: input.foodType ?? "VEG",
        basePricePaise: input.basePricePaise,
        isAvailable: input.isAvailable ?? true,
        isFeatured: input.isFeatured ?? false,
        sortOrder: input.sortOrder ?? 0,
        prepTimeMinutes: input.prepTimeMinutes ?? null,
      })
      .returning();

    if (!created) {
      throw new Error("Failed to create menu item");
    }

    return {
      ...created,
      variants: [],
    };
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
    const [updated] = await this.db
      .update(menuItems)
      .set(input)
      .where(
        and(
          eq(menuItems.id, menuItemId),
          eq(menuItems.restaurantId, restaurantId),
          isNull(menuItems.deletedAt)
        )
      )
      .returning();

    if (!updated) {
      return null;
    }

    const hydrated = await this.attachVariants(restaurantId, [updated], false);
    return hydrated[0] ?? null;
  }

  async softDeleteMenuItem(
    restaurantId: string,
    menuItemId: string
  ): Promise<void> {
    await this.db
      .update(menuItems)
      .set({ deletedAt: new Date(), isAvailable: false })
      .where(
        and(
          eq(menuItems.id, menuItemId),
          eq(menuItems.restaurantId, restaurantId),
          isNull(menuItems.deletedAt)
        )
      );
  }

  async findVariantById(
    restaurantId: string,
    menuItemId: string,
    variantId: string
  ): Promise<MenuItemVariantRecord | null> {
    const [row] = await this.db
      .select()
      .from(menuItemVariants)
      .where(
        and(
          eq(menuItemVariants.id, variantId),
          eq(menuItemVariants.menuItemId, menuItemId),
          eq(menuItemVariants.restaurantId, restaurantId),
          isNull(menuItemVariants.deletedAt)
        )
      )
      .limit(1);
    return row ?? null;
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
    const [created] = await this.db
      .insert(menuItemVariants)
      .values({
        restaurantId: input.restaurantId,
        menuItemId: input.menuItemId,
        groupName: input.groupName,
        selectionType: input.selectionType,
        name: input.name,
        priceDeltaPaise: input.priceDeltaPaise,
        isDefault: input.isDefault ?? false,
        isAvailable: input.isAvailable ?? true,
        sortOrder: input.sortOrder ?? 0,
      })
      .returning();

    if (!created) {
      throw new Error("Failed to create menu item variant");
    }
    return created;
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
    const [updated] = await this.db
      .update(menuItemVariants)
      .set(input)
      .where(
        and(
          eq(menuItemVariants.id, variantId),
          eq(menuItemVariants.menuItemId, menuItemId),
          eq(menuItemVariants.restaurantId, restaurantId),
          isNull(menuItemVariants.deletedAt)
        )
      )
      .returning();

    return updated ?? null;
  }

  async softDeleteVariant(
    restaurantId: string,
    menuItemId: string,
    variantId: string
  ): Promise<void> {
    await this.db
      .update(menuItemVariants)
      .set({ deletedAt: new Date(), isAvailable: false })
      .where(
        and(
          eq(menuItemVariants.id, variantId),
          eq(menuItemVariants.menuItemId, menuItemId),
          eq(menuItemVariants.restaurantId, restaurantId),
          isNull(menuItemVariants.deletedAt)
        )
      );
  }
}
