import http from "node:http";
import { createApp } from "./app";
import { getLogger } from "./common/logger/logger";
import { getEnv } from "./config/env";
import { checkDatabaseHealth, closeDatabasePool, getDb } from "./db";
import { DrizzleOutboxRepository, OutboxRelay } from "./realtime/outbox.repository";
import {
  closeSocketServer,
  getSocketServer,
  initSocketServer,
} from "./realtime/socket";

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const logger = getLogger();

  let shuttingDown = false;
  const app = createApp({
    isShuttingDown: () => shuttingDown,
  });

  const httpServer = http.createServer(app);
  initSocketServer(httpServer);

  const outboxRelay = new OutboxRelay(
    new DrizzleOutboxRepository(getDb()),
    getSocketServer,
    { pollIntervalMs: 3000 }
  );

  const dbHealth = await checkDatabaseHealth();
  if (!dbHealth.ok) {
    logger.warn(
      { error: dbHealth.error },
      "Initial database connectivity check failed; readiness endpoint will report not_ready until PostgreSQL is reachable"
    );
  } else {
    logger.info(
      { latencyMs: dbHealth.latencyMs },
      "Database connectivity verified"
    );
    outboxRelay.start();
  }

  httpServer.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        environment: env.NODE_ENV,
        apiPrefix: env.API_PREFIX,
      },
      `${env.APP_NAME} listening on port ${env.PORT}`
    );
  });

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, "Graceful shutdown initiated");

    const forceExitTimer = setTimeout(() => {
      logger.error(
        { timeoutMs: env.SHUTDOWN_TIMEOUT_MS },
        "Graceful shutdown timed out; forcing exit"
      );
      process.exit(1);
    }, env.SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    try {
      outboxRelay.stop();

      await closeSocketServer();
      logger.info("Socket.IO server closed");

      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      });
      logger.info("HTTP server closed");

      await closeDatabasePool();
      logger.info("PostgreSQL pool closed");

      clearTimeout(forceExitTimer);
      logger.info("Graceful shutdown complete");
      process.exit(0);
    } catch (err) {
      logger.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  process.on("unhandledRejection", (reason) => {
    logger.fatal({ reason }, "Unhandled promise rejection");
    void shutdown("unhandledRejection");
  });

  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "Uncaught exception");
    void shutdown("uncaughtException");
  });
}

void bootstrap();
