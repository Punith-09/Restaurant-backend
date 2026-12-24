import pino, { type Logger } from "pino";
import pinoHttp from "pino-http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { getEnv } from "../../config/env";

let loggerInstance: Logger | null = null;

export function getLogger(): Logger {
  if (loggerInstance) {
    return loggerInstance;
  }

  const env = getEnv();
  const isDevPretty = env.NODE_ENV === "development" && env.LOG_PRETTY;

  loggerInstance = pino({
    name: env.APP_NAME,
    level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "res.headers['set-cookie']",
        "*.password",
        "*.passwordHash",
        "*.token",
        "*.secret",
      ],
      censor: "[REDACTED]",
    },
    ...(isDevPretty
      ? {
          transport: {
            target: "pino-pretty",
            options: {
              colorize: true,
              translateTime: "SYS:standard",
              ignore: "pid,hostname",
            },
          },
        }
      : {}),
  });

  return loggerInstance;
}

export function createHttpLogger() {
  return pinoHttp({
    logger: getLogger(),
    genReqId: (req: IncomingMessage) => {
      const existing = req.headers["x-request-id"];
      if (typeof existing === "string" && existing.trim().length > 0) {
        return existing.trim();
      }
      return crypto.randomUUID();
    },
    customLogLevel: (
      _req: IncomingMessage,
      res: ServerResponse,
      err?: Error
    ) => {
      if (err || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "info";
    },
    customSuccessMessage: (req: IncomingMessage, res: ServerResponse) => {
      return `${req.method ?? "UNKNOWN"} ${req.url ?? ""} -> ${res.statusCode}`;
    },
    customErrorMessage: (
      req: IncomingMessage,
      res: ServerResponse,
      err: Error
    ) => {
      return `${req.method ?? "UNKNOWN"} ${req.url ?? ""} -> ${res.statusCode}: ${err.message}`;
    },
  });
}
