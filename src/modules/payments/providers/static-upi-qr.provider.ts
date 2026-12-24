import { BadRequestError } from "../../../common/errors/app-error";
import type {
  PaymentInitiationContext,
  PaymentInitiationResult,
  PaymentProvider,
} from "../payment-provider.interface";

export class StaticUpiQrProvider implements PaymentProvider {
  readonly method = "STATIC_UPI_QR" as const;
  readonly providerKey = "static_upi_qr";

  async initiatePayment(
    ctx: PaymentInitiationContext
  ): Promise<PaymentInitiationResult> {
    if (!ctx.settings.allowStaticUpiQr) {
      throw new BadRequestError(
        "Static UPI QR payment is not enabled for this restaurant"
      );
    }

    const vpa = ctx.settings.staticUpiVpa;
    const qrImageUrl = ctx.settings.staticUpiQrImageUrl;
    if (!vpa && !qrImageUrl) {
      throw new BadRequestError(
        "Static UPI QR payment details are not configured for this restaurant"
      );
    }

    const amountRupees = (ctx.amountPaise / 100).toFixed(2);
    const merchantName =
      ctx.settings.staticUpiMerchantName ?? ctx.restaurantName;

    const upiIntentUri = vpa
      ? `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(
          merchantName
        )}&am=${amountRupees}&cu=${encodeURIComponent(
          ctx.currency
        )}&tn=${encodeURIComponent(`Order ${ctx.orderNumber}`)}`
      : null;

    return {
      paymentMethod: this.method,
      provider: this.providerKey,
      initialPaymentStatus: "AWAITING_VERIFICATION",
      providerOrderId: null,
      metadata: {
        staticUpiVpa: vpa,
        staticUpiMerchantName: merchantName,
        staticUpiQrImageUrl: qrImageUrl,
        upiIntentUri,
        requiresManualVerification: true,
      },
    };
  }
}
