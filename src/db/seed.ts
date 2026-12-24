import { getLogger } from "../common/logger/logger";
import { closeDatabasePool, getDb } from "./index";
import { seedRbac } from "../modules/rbac/rbac.seed";

async function runSeed(): Promise<void> {
  const logger = getLogger();
  logger.info("Seeding RBAC system roles and permissions");
  await seedRbac(getDb());
  logger.info("RBAC seed completed successfully");
}

runSeed()
  .catch((err) => {
    const logger = getLogger();
    logger.fatal({ err }, "Database seed failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabasePool();
  });
