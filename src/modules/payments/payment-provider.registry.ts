import { BadRequestError } from "../../common/errors/app-error";
import type { PaymentMethod } from "../orders/orders.repository";
import type { PaymentProvider } from "./payment-provider.interface";
import { OnlineGatewayProvider } from "./providers/online-gateway.provider";
import { PayAtCounterProvider } from "./providers/pay-at-counter.provider";
import { StaticUpiQrProvider } from "./providers/static-upi-qr.provider";

export class PaymentProviderRegistry {
  private readonly providersByMethod = new Map<PaymentMethod, PaymentProvider>();

  constructor(providers?: PaymentProvider[]) {
    const list = providers ?? [
      new StaticUpiQrProvider(),
      new PayAtCounterProvider(),
      new OnlineGatewayProvider(),
    ];

    for (const provider of list) {
      this.providersByMethod.set(provider.method, provider);
    }
  }

  getByMethod(method: PaymentMethod): PaymentProvider {
    const provider = this.providersByMethod.get(method);
    if (!provider) {
      throw new BadRequestError(`Unsupported payment method: ${method}`);
    }
    return provider;
  }
}
