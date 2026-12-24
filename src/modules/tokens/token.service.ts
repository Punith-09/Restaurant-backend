import { getBusinessDateInTimeZone } from "../../common/utils/timezone";

export interface TokenCounterStore {
  incrementDailyCounter(
    restaurantId: string,
    businessDate: string
  ): Promise<number>;
}

export interface AllocateTokenResult {
  businessDate: string;
  tokenNumber: number;
  tokenDisplay: string;
}

export function formatTokenDisplay(
  tokenNumber: number,
  tokenPrefix = ""
): string {
  const padded = String(tokenNumber).padStart(3, "0");
  return `${tokenPrefix}${padded}`;
}

export class TokenService {
  async allocateNextToken(
    store: TokenCounterStore,
    input: {
      restaurantId: string;
      timezone: string;
      tokenPrefix?: string;
      now?: Date;
    }
  ): Promise<AllocateTokenResult> {
    const businessDate = getBusinessDateInTimeZone(
      input.timezone,
      input.now ?? new Date()
    );
    const tokenNumber = await store.incrementDailyCounter(
      input.restaurantId,
      businessDate
    );

    return {
      businessDate,
      tokenNumber,
      tokenDisplay: formatTokenDisplay(tokenNumber, input.tokenPrefix ?? ""),
    };
  }
}
