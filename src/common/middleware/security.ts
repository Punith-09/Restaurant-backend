import cors, { type CorsOptions } from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import type { RequestHandler } from "express";
import { getEnv } from "../../config/env";
import { TooManyRequestsError } from "../errors/app-error";

export function createCorsMiddleware(): RequestHandler {
  const env = getEnv();
  const allowedOrigins = new Set(env.CORS_ORIGINS);

  const corsOptions: CorsOptions = {
    origin: (origin, callback) => {
      // Allow requests with no Origin header (curl, server-to-server, mobile webviews/health checks)
      if (!origin) {
        callback(null, true);
        return;
      }

      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error("CORS origin not allowed"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Request-Id",
      "X-Restaurant-Id",
      "X-Order-Access-Token",
      "Idempotency-Key",
    ],
    exposedHeaders: ["X-Request-Id"],
    maxAge: 86400,
  };

  return cors(corsOptions);
}

export function createHelmetMiddleware(): RequestHandler {
  return helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  });
}

export function createRateLimitMiddleware(): RequestHandler {
  const env = getEnv();

  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: (req) => req.path.startsWith("/health"),
    handler: (_req, _res, next) => {
      next(new TooManyRequestsError());
    },
  });
}
