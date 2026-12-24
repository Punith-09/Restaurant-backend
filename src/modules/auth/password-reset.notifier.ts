import { getLogger } from "../../common/logger/logger";

export interface PasswordResetNotificationPayload {
  email: string;
  fullName: string;
  resetToken: string;
  expiresAt: Date;
}

export interface PasswordResetNotifier {
  sendPasswordReset(payload: PasswordResetNotificationPayload): Promise<void>;
}

/**
 * Default notifier logs an audit event without exposing raw tokens in production logs.
 * Replace or inject an SMTP/SES/Resend implementation when wiring email delivery.
 */
export class LoggingPasswordResetNotifier implements PasswordResetNotifier {
  async sendPasswordReset(
    payload: PasswordResetNotificationPayload
  ): Promise<void> {
    const logger = getLogger();
    logger.info(
      {
        email: payload.email,
        expiresAt: payload.expiresAt.toISOString(),
      },
      "Password reset requested and token generated"
    );
  }
}
