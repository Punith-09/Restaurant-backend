import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { timestamps, uuidPrimaryKey } from "../db/schema/columns";
import { outboxStatusEnum } from "../db/schema/enums";
import { restaurants } from "../modules/restaurants/restaurants.schema";

export const outboxEvents = pgTable(
  "outbox_events",
  {
    ...uuidPrimaryKey,
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").defaultRandom().notNull(),
    eventName: varchar("event_name", { length: 80 }).notNull(),
    aggregateType: varchar("aggregate_type", { length: 50 }).notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    targetRooms: jsonb("target_rooms")
      .$type<string[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    status: outboxStatusEnum("status").default("PENDING").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    lastError: text("last_error"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_outbox_events_event_id").on(table.eventId),
    index("idx_outbox_events_status_created").on(
      table.status,
      table.createdAt
    ),
    index("idx_outbox_events_restaurant_created").on(
      table.restaurantId,
      table.createdAt
    ),
  ]
);
