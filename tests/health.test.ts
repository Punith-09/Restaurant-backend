import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";

describe("Health endpoints & app middleware", () => {
  it("GET /health/live returns 200 alive", async () => {
    const app = createApp({
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
    });

    const res = await request(app).get("/health/live");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("alive");
  });

  it("GET /health/ready returns 200 when database is healthy and not shutting down", async () => {
    const app = createApp({
      isShuttingDown: () => false,
      checkDatabase: async () => ({ ok: true, latencyMs: 2 }),
    });

    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("ready");
    expect(res.body.data.checks.database.ok).toBe(true);
  });

  it("GET /health/ready returns 503 when database check fails", async () => {
    const app = createApp({
      isShuttingDown: () => false,
      checkDatabase: async () => ({
        ok: false,
        latencyMs: 5,
        error: "connection refused",
      }),
    });

    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.data.status).toBe("not_ready");
  });

  it("GET /health/ready returns 503 during graceful shutdown", async () => {
    const app = createApp({
      isShuttingDown: () => true,
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
    });

    const res = await request(app).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("SHUTTING_DOWN");
  });

  it("GET /api/v1/health mirrors root health check", async () => {
    const app = createApp({
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
    });

    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("ok");
  });

  it("returns 404 NOT_FOUND for unknown routes", async () => {
    const app = createApp({
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
    });

    const res = await request(app).get("/api/v1/non-existent");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("rejects disallowed CORS origins with 403", async () => {
    const app = createApp({
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
    });

    const res = await request(app)
      .get("/health/live")
      .set("Origin", "https://evil.example.com");

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("CORS_FORBIDDEN");
  });
});
