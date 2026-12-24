import { BadRequestError } from "../../../common/errors/app-error";
import type {
  PaymentInitiationContext,
  PaymentInitiationResult,
  PaymentProvider,
} from "../payment-provider.interface";

export class PayAtCounterProvider implements PaymentProvider {
  readonly method = "PAY_AT_COUNTER" as const;
  readonly providerKey = "pay_at_counter";

  async initiatePayment(
    ctx: PaymentInitiationContext
  ): Promise<PaymentInitiationResult> {
    if (!ctx.settings.allowPayAtCounter) {
      throw new BadRequestError(
        "Pay at counter is not enabled for this restaurant"
      );
    }

    return {
      paymentMethod: this.method,
      provider: this.providerKey,
      initialPaymentStatus: "PENDING",
      providerOrderId: null,
      metadata: {
        instructions:
          "Please pay at the counter. Your order token will be issued once staff verifies payment.",
      },
    };
  }
}
