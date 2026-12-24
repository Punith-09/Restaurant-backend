import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { softDelete, timestamps, uuidPrimaryKey } from "../../db/schema/columns";
import { foodTypeEnum, variantSelectionTypeEnum } from "../../db/schema/enums";
import { restaurants } from "../restaurants/restaurants.schema";

export const categories = pgTable(
  "categories",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    ...timestamps,
    ...softDelete,
  },
  (table) => [
    uniqueIndex("uq_categories_restaurant_name_active")
      .on(table.restaurantId, table.name)
      .where(sql`${table.deletedAt} IS NULL`),
    index("idx_categories_restaurant_sort").on(
      table.restaurantId,
      table.sortOrder
    ),
  ]
);

export const menuItems = pgTable(
  "menu_items",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    foodType: foodTypeEnum("food_type").default("VEG").notNull(),
    basePricePaise: integer("base_price_paise").notNull(),
    isAvailable: boolean("is_available").default(true).notNull(),
    isFeatured: boolean("is_featured").default(false).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    prepTimeMinutes: integer("prep_time_minutes"),
    ...timestamps,
    ...softDelete,
  },
  (table) => [
    index("idx_menu_items_restaurant_id").on(table.restaurantId),
    index("idx_menu_items_category_id").on(table.categoryId),
    index("idx_menu_items_restaurant_available").on(
      table.restaurantId,
      table.isAvailable
    ),
    index("idx_menu_items_restaurant_cat_sort").on(
      table.restaurantId,
      table.categoryId,
      table.sortOrder
    ),
    check(
      "chk_menu_items_base_price_paise",
      sql`${table.basePricePaise} >= 0`
    ),
    check(
      "chk_menu_items_prep_time_minutes",
      sql`${table.prepTimeMinutes} IS NULL OR ${table.prepTimeMinutes} >= 0`
    ),
  ]
);

export const menuItemVariants = pgTable(
  "menu_item_variants",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    menuItemId: uuid("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "cascade" }),
    groupName: varchar("group_name", { length: 80 })
      .default("Option")
      .notNull(),
    selectionType: variantSelectionTypeEnum("selection_type")
      .default("SINGLE")
      .notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    priceDeltaPaise: integer("price_delta_paise").default(0).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    isAvailable: boolean("is_available").default(true).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    ...timestamps,
    ...softDelete,
  },
  (table) => [
    index("idx_menu_item_variants_restaurant_id").on(table.restaurantId),
    index("idx_menu_item_variants_item_sort").on(
      table.menuItemId,
      table.sortOrder
    ),
  ]
);
