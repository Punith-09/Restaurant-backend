import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env";

describe("parseEnv", () => {
  const validEnv = {
    NODE_ENV: "development",
    PORT: "4000",
    DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/app",
    COOKIE_SECRET: "a".repeat(32),
    JWT_ACCESS_SECRET: "b".repeat(32),
    JWT_REFRESH_SECRET: "c".repeat(32),
    CORS_ORIGINS: "http://localhost:3000, https://admin.example.com",
  };

  it("parses valid environment variables and transforms CORS origins", () => {
    const parsed = parseEnv(validEnv);
    expect(parsed.PORT).toBe(4000);
    expect(parsed.API_PREFIX).toBe("/api/v1");
    expect(parsed.CORS_ORIGINS).toEqual([
      "http://localhost:3000",
      "https://admin.example.com",
    ]);
  });

  it("throws descriptive error when required secrets or DATABASE_URL are invalid", () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        DATABASE_URL: "mysql://localhost/bad",
        COOKIE_SECRET: "short",
      })
    ).toThrow(/Invalid environment configuration/);
  });
});
