import crypto from "node:crypto";
import {
  BadRequestError,
  ForbiddenError,
  UnauthorizedError,
} from "../../common/errors/app-error";
import { getEnv } from "../../config/env";
import {
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  signAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
} from "./auth.crypto";
import type { AuthRepository } from "./auth.repository";
import type { AuthenticatedUser, TenantMembership } from "./auth.types";
import type { PasswordResetNotifier } from "./password-reset.notifier";

export interface LoginInput {
  email: string;
  password: string;
  restaurantSlug?: string;
  userAgent: string | null;
  ipAddress: string | null;
}

export interface AuthSessionResult {
  user: {
    id: string;
    email: string;
    fullName: string;
    isPlatformAdmin: boolean;
  };
  memberships: TenantMembership[];
  session: {
    id: string;
    accessExpiresAt: Date;
    refreshExpiresAt: Date;
  };
  tokens: {
    accessToken: string;
    refreshToken: string;
  };
}

export class AuthService {
  constructor(
    private readonly authRepo: AuthRepository,
    private readonly passwordResetNotifier: PasswordResetNotifier
  ) {}

  async login(input: LoginInput): Promise<AuthSessionResult> {
    const user = await this.authRepo.findUserByEmail(input.email);
    if (!user || !user.isActive) {
      throw new UnauthorizedError("Invalid email or password");
    }

    const passwordMatches = await verifyPassword(
      user.passwordHash,
      input.password
    );
    if (!passwordMatches) {
      throw new UnauthorizedError("Invalid email or password");
    }

    const memberships = await this.authRepo.getUserMemberships(user.id);

    if (input.restaurantSlug && !user.isPlatformAdmin) {
      const hasMatchingTenant = memberships.some(
        (m) => m.restaurantSlug === input.restaurantSlug
      );
      if (!hasMatchingTenant) {
        throw new ForbiddenError(
          "You do not have active staff access to this restaurant"
        );
      }
    }

    if (!user.isPlatformAdmin && memberships.length === 0) {
      throw new ForbiddenError(
        "Your account has no active restaurant assignments"
      );
    }

    const sessionId = crypto.randomUUID();
    const jti = generateOpaqueToken(16);
    const access = signAccessToken({
      sub: user.id,
      sid: sessionId,
      email: user.email,
      isPlatformAdmin: user.isPlatformAdmin,
    });
    const refresh = signRefreshToken({
      sub: user.id,
      sid: sessionId,
      jti,
    });

    await this.authRepo.createSession({
      id: sessionId,
      userId: user.id,
      refreshTokenHash: hashOpaqueToken(refresh.token),
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
      expiresAt: refresh.expiresAt,
    });

    await this.authRepo.updateUserLastLogin(user.id, new Date());

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isPlatformAdmin: user.isPlatformAdmin,
      },
      memberships,
      session: {
        id: sessionId,
        accessExpiresAt: access.expiresAt,
        refreshExpiresAt: refresh.expiresAt,
      },
      tokens: {
        accessToken: access.token,
        refreshToken: refresh.token,
      },
    };
  }

  async refresh(refreshToken: string | undefined): Promise<AuthSessionResult> {
    if (!refreshToken) {
      throw new UnauthorizedError("Refresh token is missing");
    }

    const claims = verifyRefreshToken(refreshToken);
    if (!claims) {
      throw new UnauthorizedError("Invalid or expired refresh token");
    }

    const session = await this.authRepo.findSessionById(claims.sid);
    if (!session || session.userId !== claims.sub) {
      throw new UnauthorizedError("Invalid session");
    }

    if (session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedError("Session has expired or been revoked");
    }

    const presentedHash = hashOpaqueToken(refreshToken);
    if (presentedHash !== session.refreshTokenHash) {
      // Refresh token reuse detected -> revoke session immediately
      await this.authRepo.revokeSession(session.id, "REFRESH_TOKEN_REUSE");
      throw new UnauthorizedError("Refresh token is no longer valid");
    }

    const user = await this.authRepo.findUserById(session.userId);
    if (!user || !user.isActive) {
      await this.authRepo.revokeSession(session.id, "USER_INACTIVE");
      throw new UnauthorizedError("User account is inactive");
    }

    const newJti = generateOpaqueToken(16);
    const access = signAccessToken({
      sub: user.id,
      sid: session.id,
      email: user.email,
      isPlatformAdmin: user.isPlatformAdmin,
    });
    const nextRefresh = signRefreshToken({
      sub: user.id,
      sid: session.id,
      jti: newJti,
    });

    await this.authRepo.rotateSessionRefreshToken(
      session.id,
      hashOpaqueToken(nextRefresh.token),
      nextRefresh.expiresAt,
      new Date()
    );

    const memberships = await this.authRepo.getUserMemberships(user.id);

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isPlatformAdmin: user.isPlatformAdmin,
      },
      memberships,
      session: {
        id: session.id,
        accessExpiresAt: access.expiresAt,
        refreshExpiresAt: nextRefresh.expiresAt,
      },
      tokens: {
        accessToken: access.token,
        refreshToken: nextRefresh.token,
      },
    };
  }

  async logout(sessionId: string | undefined): Promise<void> {
    if (!sessionId) {
      return;
    }
    await this.authRepo.revokeSession(sessionId, "USER_LOGOUT");
  }

  async logoutAll(userId: string): Promise<void> {
    await this.authRepo.revokeAllUserSessions(userId, "USER_LOGOUT_ALL");
  }

  async requestPasswordReset(input: {
    email: string;
    ipAddress: string | null;
  }): Promise<void> {
    const user = await this.authRepo.findUserByEmail(input.email);
    if (!user || !user.isActive) {
      // Do not reveal account existence
      return;
    }

    const env = getEnv();
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashOpaqueToken(rawToken);
    const expiresAt = new Date(
      Date.now() + env.PASSWORD_RESET_TTL_MINUTES * 60 * 1000
    );

    await this.authRepo.invalidateUnusedPasswordResetTokens(user.id);
    await this.authRepo.createPasswordResetToken({
      userId: user.id,
      tokenHash,
      expiresAt,
      requestedIp: input.ipAddress,
    });

    await this.passwordResetNotifier.sendPasswordReset({
      email: user.email,
      fullName: user.fullName,
      resetToken: rawToken,
      expiresAt,
    });
  }

  async resetPassword(input: {
    token: string;
    newPassword: string;
  }): Promise<void> {
    const tokenHash = hashOpaqueToken(input.token);
    const resetRecord =
      await this.authRepo.findValidPasswordResetToken(tokenHash);

    if (!resetRecord) {
      throw new BadRequestError("Invalid or expired password reset token");
    }

    const user = await this.authRepo.findUserById(resetRecord.userId);
    if (!user || !user.isActive) {
      throw new BadRequestError("Invalid or expired password reset token");
    }

    const newHash = await hashPassword(input.newPassword);
    await this.authRepo.updateUserPassword(user.id, newHash);
    await this.authRepo.markPasswordResetTokenUsed(resetRecord.id);
    await this.authRepo.revokeAllUserSessions(user.id, "PASSWORD_RESET");
  }

  async changePassword(input: {
    auth: AuthenticatedUser;
    currentPassword: string;
    newPassword: string;
  }): Promise<void> {
    const user = await this.authRepo.findUserById(input.auth.userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedError("User account is not active");
    }

    const matches = await verifyPassword(
      user.passwordHash,
      input.currentPassword
    );
    if (!matches) {
      throw new UnauthorizedError("Current password is incorrect");
    }

    const newHash = await hashPassword(input.newPassword);
    await this.authRepo.updateUserPassword(user.id, newHash);
    await this.authRepo.revokeAllUserSessions(
      user.id,
      "PASSWORD_CHANGED",
      input.auth.sessionId
    );
  }

  async getCurrentUser(auth: AuthenticatedUser): Promise<{
    user: {
      id: string;
      email: string;
      fullName: string;
      phone: string | null;
      isEmailVerified: boolean;
      isPlatformAdmin: boolean;
      lastLoginAt: Date | null;
    };
    memberships: TenantMembership[];
  }> {
    const user = await this.authRepo.findUserById(auth.userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedError("User account is not active");
    }

    const memberships = await this.authRepo.getUserMemberships(user.id);

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        isEmailVerified: user.isEmailVerified,
        isPlatformAdmin: user.isPlatformAdmin,
        lastLoginAt: user.lastLoginAt,
      },
      memberships,
    };
  }
}
