import type {
  PaymentMethod,
  PaymentStatus,
} from "../orders/orders.repository";
import type { RestaurantSettingsRecord } from "../restaurants/restaurants.repository";

export interface PaymentInitiationContext {
  restaurantId: string;
  restaurantName: string;
  orderNumber: string;
  amountPaise: number;
  currency: string;
  settings: RestaurantSettingsRecord;
}

export interface PaymentInitiationResult {
  paymentMethod: PaymentMethod;
  provider: string;
  initialPaymentStatus: PaymentStatus;
  providerOrderId: string | null;
  metadata: Record<string, unknown>;
}

export interface GatewaySignatureVerificationInput {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
}

export interface WebhookVerificationInput {
  rawBody: string;
  signature: string | undefined;
}

export interface ParsedPaymentWebhookEvent {
  eventId: string;
  eventType: "payment.captured" | "payment.failed";
  providerOrderId: string;
  providerPaymentId: string;
  amountPaise: number;
  failureReason?: string;
  rawPayload: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly method: PaymentMethod;
  readonly providerKey: string;
  initiatePayment(
    ctx: PaymentInitiationContext
  ): Promise<PaymentInitiationResult>;
  verifyCheckoutSignature?(
    input: GatewaySignatureVerificationInput
  ): boolean;
  verifyAndParseWebhook?(
    input: WebhookVerificationInput
  ): ParsedPaymentWebhookEvent | null;
}
