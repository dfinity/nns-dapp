import type { UsdExchangeRate } from "$lib/canisters/nns-dapp/nns-dapp.types";
import { nowInSeconds } from "$lib/utils/date.utils";

export const mockIcpUsdExchangeRate = (icpPrice = 10): UsdExchangeRate => ({
  symbol: "ICP",
  rate: BigInt(Math.round(icpPrice * 100_000_000)),
  decimals: 8,
  timestamp_seconds: BigInt(nowInSeconds() - 5 * 60),
});
