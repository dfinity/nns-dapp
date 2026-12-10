import { queryUsdExchangeRates } from "$lib/api/nns-dapp.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { ProviderErrors, type TickersData } from "$lib/types/tickers";
import { nowInSeconds } from "$lib/utils/date.utils";
import { isNullish } from "@dfinity/utils";

// The canister asks the XRC every 5 minutes for the rate of 5 minutes ago.
// An older rate means that the canister could not get a new one.
const MAX_RATE_AGE_SECONDS = 60 * 60;

// The nns-dapp canister gets the ICP/USD rate from the exchange rate canister (XRC).
export const xrcTickerProvider = async (): Promise<TickersData> => {
  const rates = await queryUsdExchangeRates();
  const icpRate = rates.find(({ symbol }) => symbol === "ICP");
  if (isNullish(icpRate)) throw new Error(ProviderErrors.NO_DATA);

  if (
    nowInSeconds() - Number(icpRate.timestamp_seconds) >
    MAX_RATE_AGE_SECONDS
  ) {
    throw new Error(ProviderErrors.EXPIRED_ICP_PRICE);
  }

  const icpPriceInUsd = Number(icpRate.rate) / 10 ** icpRate.decimals;
  if (icpPriceInUsd <= 0 || !Number.isFinite(icpPriceInUsd)) {
    throw new Error(ProviderErrors.INVALID_ICP_PRICE);
  }

  return { [LEDGER_CANISTER_ID.toText()]: icpPriceInUsd };
};
