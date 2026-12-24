import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError, type ErrorDetails } from "../errors/app-error";
import { getLogger } from "../logger/logger";
import { getEnv } from "../../config/env";

interface PgErrorLike {
  code?: string;
  detail?: string;
  constraint?: string;
}

function isPgError(err: unknown): err is PgErrorLike {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as PgErrorLike).code === "string"
  );
}

function isSyntaxJsonError(err: unknown): err is SyntaxError & { status?: number } {
  return (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400
  );
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const logger = getLogger();
  const env = getEnv();
  const requestId = req.requestId ?? (typeof req.id === "string" ? req.id : undefined);

  let statusCode = 500;
  let code = "INTERNAL_SERVER_ERROR";
  let message = "An unexpected error occurred";
  let details: ErrorDetails[] | undefined;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    statusCode = 422;
    code = "VALIDATION_ERROR";
    message = "Validation failed";
    details = err.issues.map((issue) => ({
      field: issue.path.join(".") || undefined,
      message: issue.message,
      code: issue.code,
    }));
  } else if (isSyntaxJsonError(err)) {
    statusCode = 400;
    code = "INVALID_JSON";
    message = "Malformed JSON request body";
  } else if (isPgError(err)) {
    switch (err.code) {
      case "23505":
        statusCode = 409;
        code = "UNIQUE_VIOLATION";
        message = "A record with the same unique identifier already exists";
        break;
      case "23503":
        statusCode = 400;
        code = "FOREIGN_KEY_VIOLATION";
        message = "Referenced record does not exist";
        break;
      case "23514":
        statusCode = 400;
        code = "CHECK_VIOLATION";
        message = "Input violates database constraints";
        break;
      case "22P02":
        statusCode = 400;
        code = "INVALID_INPUT_SYNTAX";
        message = "Invalid identifier or value format";
        break;
      default:
        statusCode = 500;
        code = "DATABASE_ERROR";
        message = "A database error occurred";
        break;
    }
  } else if (err instanceof Error && err.message === "CORS origin not allowed") {
    statusCode = 403;
    code = "CORS_FORBIDDEN";
    message = "Origin is not permitted by CORS policy";
  }

  if (statusCode >= 500) {
    logger.error(
      {
        err,
        requestId,
        method: req.method,
        path: req.originalUrl,
      },
      "Unhandled server error"
    );
  } else {
    logger.warn(
      {
        code,
        statusCode,
        requestId,
        method: req.method,
        path: req.originalUrl,
        details,
      },
      message
    );
  }

  const payload: Record<string, unknown> = {
    success: false,
    error: {
      code,
      message,
      ...(details && details.length > 0 ? { details } : {}),
      ...(requestId ? { requestId } : {}),
      ...(env.NODE_ENV === "development" && err instanceof Error && statusCode >= 500
        ? { stack: err.stack }
        : {}),
    },
  };

  res.status(statusCode).json(payload);
}
