import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BadRequestError } from "../src/common/errors/app-error";
import { errorHandler } from "../src/common/middleware/error-handler";
import { requestIdMiddleware } from "../src/common/middleware/request-id";
import { validateRequest } from "../src/common/middleware/validate";

describe("validateRequest & errorHandler", () => {
  function buildTestApp() {
    const app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());

    app.post(
      "/items/:id",
      validateRequest({
        params: z.object({ id: z.string().uuid() }),
        query: z.object({ includeInactive: z.enum(["true", "false"]).optional() }),
        body: z.object({
          name: z.string().min(2),
          pricePaise: z.number().int().nonnegative(),
        }),
      }),
      (req, res) => {
        res.status(200).json({
          success: true,
          params: req.params,
          query: req.query,
          body: req.body,
        });
      }
    );

    app.get("/app-error", () => {
      throw new BadRequestError("Invalid order transition");
    });

    app.get("/pg-unique-error", () => {
      const err = Object.assign(new Error("duplicate key"), { code: "23505" });
      throw err;
    });

    app.use(errorHandler);
    return app;
  }

  it("passes validated params, query, and body to handler", async () => {
    const app = buildTestApp();
    const id = "550e8400-e29b-41d4-a716-446655440000";

    const res = await request(app)
      .post(`/items/${id}?includeInactive=true`)
      .send({ name: "Masala Dosa", pricePaise: 12000 });

    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(res.body.body).toEqual({ name: "Masala Dosa", pricePaise: 12000 });
  });

  it("returns 422 VALIDATION_ERROR with structured field details", async () => {
    const app = buildTestApp();

    const res = await request(app)
      .post("/items/not-a-uuid")
      .send({ name: "A", pricePaise: -5 });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.length).toBe(3);
  });

  it("maps AppError subclasses cleanly", async () => {
    const app = buildTestApp();
    const res = await request(app).get("/app-error");

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("BAD_REQUEST");
    expect(res.body.error.message).toBe("Invalid order transition");
  });

  it("maps PostgreSQL unique violations (23505) to 409 CONFLICT", async () => {
    const app = buildTestApp();
    const res = await request(app).get("/pg-unique-error");

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("UNIQUE_VIOLATION");
  });

  it("returns 400 INVALID_JSON on malformed JSON payload", async () => {
    const app = buildTestApp();
    const res = await request(app)
      .post("/items/550e8400-e29b-41d4-a716-446655440000")
      .set("Content-Type", "application/json")
      .send("{bad json");

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});
