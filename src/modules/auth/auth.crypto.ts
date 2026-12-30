import crypto from "node:crypto";
import argon2 from "argon2";
import type { CookieOptions, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { getEnv } from "../../config/env";

export const AUTH_COOKIES = {
  ACCESS_TOKEN: "ro_access_token",
  REFRESH_TOKEN: "ro_refresh_token",
} as const;

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  email: string;
  isPlatformAdmin: boolean;
  type: "access";
}

export interface RefreshTokenClaims {
  sub: string;
  sid: string;
  jti: string;
  type: "refresh";
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2.hash(plainPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyPassword(
  passwordHash: string,
  plainPassword: string
): Promise<boolean> {
  try {
    return await argon2.verify(passwordHash, plainPassword);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function signAccessToken(claims: Omit<AccessTokenClaims, "type">): {
  token: string;
  expiresAt: Date;
} {
  const env = getEnv();
  const payload: AccessTokenClaims = {
    ...claims,
    type: "access",
  };

  const token = jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    issuer: env.APP_NAME,
    audience: "restaurant-ordering-api",
  });

  const expiresAt = new Date(Date.now() + env.JWT_ACCESS_TTL_SECONDS * 1000);
  return { token, expiresAt };
}

export function verifyAccessToken(token: string): AccessTokenClaims | null {
  const env = getEnv();
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: env.APP_NAME,
      audience: "restaurant-ordering-api",
    }) as JwtPayload & Partial<AccessTokenClaims>;

    if (
      decoded.type !== "access" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.sid !== "string" ||
      typeof decoded.email !== "string"
    ) {
      return null;
    }

    return {
      sub: decoded.sub,
      sid: decoded.sid,
      email: decoded.email,
      isPlatformAdmin: Boolean(decoded.isPlatformAdmin),
      type: "access",
    };
  } catch {
    return null;
  }
}

export function signRefreshToken(claims: Omit<RefreshTokenClaims, "type">): {
  token: string;
  expiresAt: Date;
} {
  const env = getEnv();
  const payload: RefreshTokenClaims = {
    ...claims,
    type: "refresh",
  };

  const token = jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_TTL_SECONDS,
    issuer: env.APP_NAME,
    audience: "restaurant-ordering-refresh",
  });

  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_SECONDS * 1000);
  return { token, expiresAt };
}

export function verifyRefreshToken(token: string): RefreshTokenClaims | null {
  const env = getEnv();
  try {
    const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
      issuer: env.APP_NAME,
      audience: "restaurant-ordering-refresh",
    }) as JwtPayload & Partial<RefreshTokenClaims>;

    if (
      decoded.type !== "refresh" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.sid !== "string" ||
      typeof decoded.jti !== "string"
    ) {
      return null;
    }

    return {
      sub: decoded.sub,
      sid: decoded.sid,
      jti: decoded.jti,
      type: "refresh",
    };
  } catch {
    return null;
  }
}

function baseCookieOptions(): CookieOptions {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: env.NODE_ENV === "production" ? "none" : "lax",
    secure: env.NODE_ENV === "production",
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

export function setAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string }
): void {
  const env = getEnv();
  const common = baseCookieOptions();

  res.cookie(AUTH_COOKIES.ACCESS_TOKEN, tokens.accessToken, {
    ...common,
    path: "/",
    maxAge: env.JWT_ACCESS_TTL_SECONDS * 1000,
  });

  res.cookie(AUTH_COOKIES.REFRESH_TOKEN, tokens.refreshToken, {
    ...common,
    path: `${env.API_PREFIX}/auth`,
    maxAge: env.JWT_REFRESH_TTL_SECONDS * 1000,
  });
}

export function clearAuthCookies(res: Response): void {
  const env = getEnv();
  const common = baseCookieOptions();

  res.clearCookie(AUTH_COOKIES.ACCESS_TOKEN, {
    ...common,
    path: "/",
  });

  res.clearCookie(AUTH_COOKIES.REFRESH_TOKEN, {
    ...common,
    path: `${env.API_PREFIX}/auth`,
  });
}
