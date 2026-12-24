import crypto from "node:crypto";
import { and, asc, eq, lt } from "drizzle-orm";
import type { Server as SocketIOServer } from "socket.io";
import { getLogger } from "../common/logger/logger";
import type { Database } from "../db";
import { outboxEvents } from "./outbox.schema";

export type OutboxStatus = "PENDING" | "PUBLISHED" | "FAILED";

export interface OutboxEventRecord {
  id: string;
  restaurantId: string;
  eventId: string;
  eventName: string;
  aggregateType: string;
  aggregateId: string;
  targetRooms: string[];
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
  publishedAt: Date | null;
  createdAt: Date;
}

export interface EnqueueOutboxEventInput {
  restaurantId: string;
  eventId?: string;
  eventName: string;
  aggregateType: string;
  aggregateId: string;
  targetRooms: string[];
  payload: Record<string, unknown>;
}

export interface OutboxRepository {
  enqueue(input: EnqueueOutboxEventInput): Promise<OutboxEventRecord>;
  findPendingBatch(limit: number): Promise<OutboxEventRecord[]>;
  markPublished(id: string): Promise<void>;
  markAttemptFailed(
    id: string,
    error: string,
    maxAttempts: number
  ): Promise<void>;
}

export class DrizzleOutboxRepository implements OutboxRepository {
  constructor(private readonly db: Database) {}

  async enqueue(input: EnqueueOutboxEventInput): Promise<OutboxEventRecord> {
    const eventId = input.eventId ?? crypto.randomUUID();
    const [existing] = await this.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.eventId, eventId))
      .limit(1);

    if (existing) {
      return existing;
    }

    const [created] = await this.db
      .insert(outboxEvents)
      .values({
        restaurantId: input.restaurantId,
        eventId,
        eventName: input.eventName,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        targetRooms: input.targetRooms,
        payload: input.payload,
        status: "PENDING",
      })
      .returning();

    if (!created) {
      throw new Error("Failed to enqueue outbox event");
    }
    return created;
  }

  async findPendingBatch(limit: number): Promise<OutboxEventRecord[]> {
    return this.db
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.status, "PENDING"),
          lt(outboxEvents.attempts, 10)
        )
      )
      .orderBy(asc(outboxEvents.createdAt))
      .limit(limit);
  }

  async markPublished(id: string): Promise<void> {
    await this.db
      .update(outboxEvents)
      .set({
        status: "PUBLISHED",
        publishedAt: new Date(),
        lastError: null,
      })
      .where(eq(outboxEvents.id, id));
  }

  async markAttemptFailed(
    id: string,
    error: string,
    maxAttempts: number
  ): Promise<void> {
    const [current] = await this.db
      .select({ attempts: outboxEvents.attempts })
      .from(outboxEvents)
      .where(eq(outboxEvents.id, id))
      .limit(1);

    if (!current) return;
    const nextAttempts = current.attempts + 1;

    await this.db
      .update(outboxEvents)
      .set({
        attempts: nextAttempts,
        lastError: error,
        status: nextAttempts >= maxAttempts ? "FAILED" : "PENDING",
      })
      .where(eq(outboxEvents.id, id));
  }
}

export class OutboxRelay {
  private timer: NodeJS.Timeout | null = null;
  private isFlushing = false;

  constructor(
    private readonly outboxRepo: OutboxRepository,
    private readonly getIo: () => SocketIOServer | null,
    private readonly options: {
      pollIntervalMs?: number;
      batchSize?: number;
      maxAttempts?: number;
    } = {}
  ) {}

  start(): void {
    if (this.timer) return;
    const interval = this.options.pollIntervalMs ?? 2000;
    this.timer = setInterval(() => {
      void this.flushPending();
    }, interval);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async publishRecord(record: OutboxEventRecord): Promise<boolean> {
    const io = this.getIo();
    if (!io) {
      return false;
    }

    const envelope = {
      ...record.payload,
      eventId: record.eventId,
      eventName: record.eventName,
    };

    for (const room of record.targetRooms) {
      io.to(room).emit(record.eventName, envelope);
    }

    await this.outboxRepo.markPublished(record.id);
    return true;
  }

  async flushPending(): Promise<number> {
    if (this.isFlushing) return 0;
    const io = this.getIo();
    if (!io) return 0;

    this.isFlushing = true;
    let publishedCount = 0;

    try {
      const batch = await this.outboxRepo.findPendingBatch(
        this.options.batchSize ?? 50
      );

      for (const record of batch) {
        try {
          const ok = await this.publishRecord(record);
          if (ok) {
            publishedCount += 1;
          }
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Unknown outbox publish error";
          await this.outboxRepo.markAttemptFailed(
            record.id,
            message,
            this.options.maxAttempts ?? 10
          );
          getLogger().warn(
            { err, outboxId: record.id, eventName: record.eventName },
            "Failed to publish outbox event"
          );
        }
      }
    } finally {
      this.isFlushing = false;
    }

    return publishedCount;
  }
}
