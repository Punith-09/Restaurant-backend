import type { NextFunction, Request, Response } from "express";
import type { AnyZodObject, ZodEffects, ZodTypeAny } from "zod";
import { ValidationError, type ErrorDetails } from "../errors/app-error";

export type RequestSchema = {
  body?: AnyZodObject | ZodEffects<AnyZodObject> | ZodTypeAny;
  query?: AnyZodObject | ZodEffects<AnyZodObject> | ZodTypeAny;
  params?: AnyZodObject | ZodEffects<AnyZodObject> | ZodTypeAny;
};

function formatZodIssues(
  issues: Array<{ path: (string | number)[]; message: string; code: string }>,
  location: "body" | "query" | "params"
): ErrorDetails[] {
  return issues.map((issue) => ({
    field: issue.path.length > 0 ? `${location}.${issue.path.join(".")}` : location,
    message: issue.message,
    code: issue.code,
  }));
}

export function validateRequest(schemas: RequestSchema) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const details: ErrorDetails[] = [];

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error.issues, "params"));
      } else {
        req.params = parsed.data as Request["params"];
      }
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error.issues, "query"));
      } else {
        req.query = parsed.data as Request["query"];
      }
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error.issues, "body"));
      } else {
        req.body = parsed.data;
      }
    }

    if (details.length > 0) {
      next(new ValidationError("Request validation failed", details));
      return;
    }

    next();
  };
}
