import { queryUsdExchangeRates } from "$lib/api/nns-dapp.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { ProviderErrors, type TickersData } from "$lib/types/tickers";
import { isNullish } from "@dfinity/utils";

// The nns-dapp canister gets the ICP/USD rate from the exchange rate canister (XRC).
export const xrcTickerProvider = async (): Promise<TickersData> => {
  const rates = await queryUsdExchangeRates();
  const icpRate = rates.find(({ symbol }) => symbol === "ICP");
  if (isNullish(icpRate)) throw new Error(ProviderErrors.NO_DATA);

  const icpPriceInUsd = Number(icpRate.rate) / 10 ** icpRate.decimals;
  if (icpPriceInUsd <= 0 || !Number.isFinite(icpPriceInUsd)) {
    throw new Error(ProviderErrors.INVALID_ICP_PRICE);
  }

  return { [LEDGER_CANISTER_ID.toText()]: icpPriceInUsd };
};
