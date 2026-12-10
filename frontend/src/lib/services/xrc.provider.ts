import { queryUsdExchangeRates } from "$lib/api/nns-dapp.api";
import type { UsdExchangeRate } from "$lib/canisters/nns-dapp/nns-dapp.types";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { CKUSDT_LEDGER_CANISTER_ID_TEXT } from "$lib/constants/ck-canister-ids.constants";
import { CKBTC_LEDGER_CANISTER_ID } from "$lib/constants/ckbtc-canister-ids.constants";
import { CKETH_LEDGER_CANISTER_ID } from "$lib/constants/cketh-canister-ids.constants";
import { CKUSDC_LEDGER_CANISTER_ID } from "$lib/constants/ckusdc-canister-ids.constants";
import { ProviderErrors, type TickerQuotes } from "$lib/types/tickers";
import { nowInSeconds } from "$lib/utils/date.utils";
import { isNullish } from "@dfinity/utils";

// The canister asks the XRC every 5 minutes for the rate of 5 minutes ago.
// An older rate means that the canister could not get a new one.
const MAX_RATE_AGE_SECONDS = 60 * 60;

// The ck tokens that use the rate of their underlying asset.
const CK_LEDGER_IDS_BY_SYMBOL: Record<string, string> = {
  BTC: CKBTC_LEDGER_CANISTER_ID.toText(),
  ETH: CKETH_LEDGER_CANISTER_ID.toText(),
  USDC: CKUSDC_LEDGER_CANISTER_ID.toText(),
  USDT: CKUSDT_LEDGER_CANISTER_ID_TEXT,
};

// The ledgers that get a price when every rate is available.
export const XRC_PRICED_LEDGER_IDS: string[] = [
  LEDGER_CANISTER_ID.toText(),
  ...Object.values(CK_LEDGER_IDS_BY_SYMBOL),
];

export const isQuoteExpired = (timestampSeconds: number): boolean =>
  nowInSeconds() - timestampSeconds > MAX_RATE_AGE_SECONDS;

const isExpired = ({ timestamp_seconds }: UsdExchangeRate): boolean =>
  isQuoteExpired(Number(timestamp_seconds));

const toUsdPrice = ({ rate, decimals }: UsdExchangeRate): number =>
  Number(rate) / 10 ** decimals;

const isValidPrice = (price: number): boolean =>
  price > 0 && Number.isFinite(price);

// The nns-dapp canister gets the USD rates from the exchange rate canister (XRC).
// The ICP price is required. A ck token without a valid rate has no price.
export const xrcTickerProvider = async (): Promise<TickerQuotes> => {
  const rates = await queryUsdExchangeRates();
  const icpRate = rates.find(({ symbol }) => symbol === "ICP");
  if (isNullish(icpRate)) throw new Error(ProviderErrors.NO_DATA);

  if (isExpired(icpRate)) {
    throw new Error(ProviderErrors.EXPIRED_ICP_PRICE);
  }

  const icpPriceInUsd = toUsdPrice(icpRate);
  if (!isValidPrice(icpPriceInUsd)) {
    throw new Error(ProviderErrors.INVALID_ICP_PRICE);
  }

  const quotes: TickerQuotes = {
    [LEDGER_CANISTER_ID.toText()]: {
      price: icpPriceInUsd,
      timestampSeconds: Number(icpRate.timestamp_seconds),
    },
  };

  for (const rate of rates) {
    const ledgerId = CK_LEDGER_IDS_BY_SYMBOL[rate.symbol];
    if (isNullish(ledgerId) || isExpired(rate)) continue;

    const price = toUsdPrice(rate);
    if (isValidPrice(price)) {
      quotes[ledgerId] = {
        price,
        timestampSeconds: Number(rate.timestamp_seconds),
      };
    }
  }

  return quotes;
};
