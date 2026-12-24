import crypto from "node:crypto";
import { z } from "zod";
import {
  BadRequestError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "../../../common/errors/app-error";
import { getEnv } from "../../../config/env";
import type {
  GatewaySignatureVerificationInput,
  ParsedPaymentWebhookEvent,
  PaymentInitiationContext,
  PaymentInitiationResult,
  PaymentProvider,
  WebhookVerificationInput,
} from "../payment-provider.interface";

const webhookPayloadSchema = z.object({
  eventId: z.string().trim().min(1),
  eventType: z.enum(["payment.captured", "payment.failed"]),
  providerOrderId: z.string().trim().min(1),
  providerPaymentId: z.string().trim().min(1),
  amountPaise: z.number().int().positive(),
  failureReason: z.string().optional(),
});

function timingSafeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signGatewayPayload(
  providerOrderId: string,
  providerPaymentId: string,
  secret: string
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${providerOrderId}|${providerPaymentId}`)
    .digest("hex");
}

export function signWebhookBody(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

export class OnlineGatewayProvider implements PaymentProvider {
  readonly method = "ONLINE_GATEWAY" as const;
  readonly providerKey = "hmac_gateway";

  async initiatePayment(
    ctx: PaymentInitiationContext
  ): Promise<PaymentInitiationResult> {
    if (!ctx.settings.allowOnlineGateway) {
      throw new BadRequestError(
        "Online gateway payment is not enabled for this restaurant"
      );
    }

    const env = getEnv();
    if (!env.PAYMENT_GATEWAY_SECRET) {
      throw new ServiceUnavailableError(
        "Online payment gateway is not configured on the server"
      );
    }

    const providerOrderId = `gw_ord_${crypto
      .randomUUID()
      .replace(/-/g, "")
      .slice(0, 20)}`;

    return {
      paymentMethod: this.method,
      provider: ctx.settings.onlineGatewayProvider ?? this.providerKey,
      initialPaymentStatus: "PENDING",
      providerOrderId,
      metadata: {
        gatewayProvider: ctx.settings.onlineGatewayProvider ?? this.providerKey,
        providerOrderId,
        amountPaise: ctx.amountPaise,
        currency: ctx.currency,
      },
    };
  }

  verifyCheckoutSignature(input: GatewaySignatureVerificationInput): boolean {
    const env = getEnv();
    if (!env.PAYMENT_GATEWAY_SECRET) {
      throw new ServiceUnavailableError(
        "Online payment gateway is not configured on the server"
      );
    }

    const expected = signGatewayPayload(
      input.providerOrderId,
      input.providerPaymentId,
      env.PAYMENT_GATEWAY_SECRET
    );
    return timingSafeHexEquals(expected, input.signature.trim());
  }

  verifyAndParseWebhook(
    input: WebhookVerificationInput
  ): ParsedPaymentWebhookEvent | null {
    const env = getEnv();
    if (!env.PAYMENT_WEBHOOK_SECRET) {
      throw new ServiceUnavailableError(
        "Payment webhook secret is not configured on the server"
      );
    }

    if (!input.signature || input.signature.trim().length === 0) {
      throw new UnauthorizedError("Missing payment webhook signature");
    }

    const expectedSignature = signWebhookBody(
      input.rawBody,
      env.PAYMENT_WEBHOOK_SECRET
    );

    if (!timingSafeHexEquals(expectedSignature, input.signature.trim())) {
      throw new UnauthorizedError("Invalid payment webhook signature");
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(input.rawBody);
    } catch {
      throw new BadRequestError("Malformed webhook JSON payload");
    }

    const parsed = webhookPayloadSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new BadRequestError("Invalid webhook payload structure");
    }

    return {
      ...parsed.data,
      rawPayload: parsedJson as Record<string, unknown>,
    };
  }
}
