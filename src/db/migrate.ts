import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getLogger } from "../common/logger/logger";
import { closeDatabasePool, getDb } from "./index";

async function runMigrations(): Promise<void> {
  const logger = getLogger();
  const migrationsFolder = path.resolve(process.cwd(), "drizzle");

  logger.info({ migrationsFolder }, "Starting database migrations");
  const db = getDb();
  await migrate(db, { migrationsFolder });
  logger.info("Database migrations completed successfully");
}

runMigrations()
  .catch((err) => {
    const logger = getLogger();
    logger.fatal({ err }, "Database migration failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabasePool();
  });
