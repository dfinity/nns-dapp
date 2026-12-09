import type { UsdExchangeRate } from "$lib/canisters/nns-dapp/nns-dapp.types";

export const mockIcpUsdExchangeRate = (icpPrice = 10): UsdExchangeRate => ({
  symbol: "ICP",
  rate: BigInt(Math.round(icpPrice * 100_000_000)),
  decimals: 8,
  timestamp_seconds: 1_796_807_160n,
});
