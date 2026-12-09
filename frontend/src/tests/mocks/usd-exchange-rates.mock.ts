import type { UsdExchangeRate } from "$lib/canisters/nns-dapp/nns-dapp.types";
import { nowInSeconds } from "$lib/utils/date.utils";

export const mockUsdExchangeRate = (
  symbol: string,
  price: number
): UsdExchangeRate => ({
  symbol,
  rate: BigInt(Math.round(price * 100_000_000)),
  decimals: 8,
  timestamp_seconds: BigInt(nowInSeconds() - 5 * 60),
});

export const mockIcpUsdExchangeRate = (icpPrice = 10): UsdExchangeRate =>
  mockUsdExchangeRate("ICP", icpPrice);
