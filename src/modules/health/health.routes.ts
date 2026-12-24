import { Router, type Request, type Response } from "express";
import { asyncHandler } from "../../common/utils/async-handler";
import { getEnv } from "../../config/env";
import { checkDatabaseHealth } from "../../db";

export interface HealthRouterOptions {
  isShuttingDown?: () => boolean;
  checkDatabase?: typeof checkDatabaseHealth;
}

export function createHealthRouter(options: HealthRouterOptions = {}): Router {
  const router = Router();
  const isShuttingDown = options.isShuttingDown ?? (() => false);
  const checkDatabase = options.checkDatabase ?? checkDatabaseHealth;

  router.get("/live", (_req: Request, res: Response) => {
    const env = getEnv();
    res.status(200).json({
      success: true,
      data: {
        status: "alive",
        service: env.APP_NAME,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    });
  });

  router.get(
    "/ready",
    asyncHandler(async (_req: Request, res: Response) => {
      const env = getEnv();

      if (isShuttingDown()) {
        res.status(503).json({
          success: false,
          error: {
            code: "SHUTTING_DOWN",
            message: "Server is shutting down",
          },
        });
        return;
      }

      const db = await checkDatabase();
      const statusCode = db.ok ? 200 : 503;

      res.status(statusCode).json({
        success: db.ok,
        data: {
          status: db.ok ? "ready" : "not_ready",
          service: env.APP_NAME,
          environment: env.NODE_ENV,
          checks: {
            database: db,
          },
          timestamp: new Date().toISOString(),
        },
      });
    })
  );

  router.get(
    "/",
    asyncHandler(async (_req: Request, res: Response) => {
      const env = getEnv();
      const shuttingDown = isShuttingDown();
      const db = shuttingDown
        ? { ok: false, latencyMs: 0, error: "Server is shutting down" }
        : await checkDatabase();

      const healthy = !shuttingDown && db.ok;

      res.status(healthy ? 200 : 503).json({
        success: healthy,
        data: {
          status: healthy ? "ok" : "degraded",
          service: env.APP_NAME,
          environment: env.NODE_ENV,
          uptimeSeconds: Math.floor(process.uptime()),
          checks: {
            database: db,
          },
          timestamp: new Date().toISOString(),
        },
      });
    })
  );

  return router;
}
