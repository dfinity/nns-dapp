import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import {
  XRC_PRICED_LEDGER_IDS,
  isQuoteExpired,
  xrcTickerProvider,
} from "$lib/services/xrc.provider";
import { tickerProviderStore } from "$lib/stores/ticker-provider.store";
import { tickersStore } from "$lib/stores/tickers.store";
import {
  TickersProviders,
  type ProviderLoader,
  type TickerQuotes,
  type TickersData,
  type TickersStoreData,
} from "$lib/types/tickers";
import { isNullish, nonNullish } from "@dfinity/utils";
import { get } from "svelte/store";

export const providers: TickersProviders[] = [TickersProviders.XRC];
const providersLoaders = new Map<TickersProviders, ProviderLoader>([
  [TickersProviders.XRC, xrcTickerProvider],
]);

// The canister can return an old rate or no rate for a short time, for
// example after an upgrade. It gets new rates every 5 minutes.
const FIRST_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_DELAY_MS = 5 * 60_000;
const MAX_RETRIES = 10;

let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
// Callers that start at the same time share one load and one retry chain.
let initialLoad: Promise<void> | undefined;
// The quotes of the current load and its retries.
let quotes: TickerQuotes = {};

const removeExpiredQuotes = () => {
  quotes = Object.fromEntries(
    Object.entries(quotes).filter(
      ([, { timestampSeconds }]) => !isQuoteExpired(timestampSeconds)
    )
  );
};

const hasAllQuotes = (): boolean =>
  XRC_PRICED_LEDGER_IDS.every((ledgerId) => nonNullish(quotes[ledgerId]));

const hasAllPrices = (data: TickersStoreData): boolean =>
  nonNullish(data) &&
  data !== "error" &&
  XRC_PRICED_LEDGER_IDS.every((ledgerId) => nonNullish(data[ledgerId]));

const toTickersData = (quotes: TickerQuotes): TickersData =>
  Object.fromEntries(
    Object.entries(quotes).map(([ledgerId, { price }]) => [ledgerId, price])
  );

const fetchQuotes = async (): Promise<void> => {
  for (const p of providers) {
    try {
      const provider = providersLoaders.get(p);
      if (isNullish(provider)) continue;

      const newQuotes = await provider();

      // A retry adds the new quotes to the quotes of the earlier attempts.
      quotes = { ...quotes, ...newQuotes };
      tickerProviderStore.set(p);
      return;
    } catch (error) {
      console.error(error);
    }
  }
};

// Publishes the quotes that did not expire, also after a failed attempt.
// Without an ICP price, the tickers are in error state.
const publishQuotes = () => {
  removeExpiredQuotes();

  if (isNullish(quotes[LEDGER_CANISTER_ID.toText()])) {
    tickerProviderStore.set(undefined);
    tickersStore.set("error");
    return;
  }

  tickersStore.set(toTickersData(quotes));
};

const loadTickersWithRetry = async (): Promise<void> => {
  await fetchQuotes();
  publishQuotes();

  // Retry also when some quotes are missing or expired.
  if (hasAllQuotes()) {
    retries = 0;
    return;
  }

  if (retries >= MAX_RETRIES) return;

  const delay = Math.min(
    FIRST_RETRY_DELAY_MS * 2 ** retries,
    MAX_RETRY_DELAY_MS
  );
  retries++;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    // Something else set the tickers in the meantime.
    if (hasAllPrices(get(tickersStore))) return;
    loadTickersWithRetry();
  }, delay);
};

export const loadTickers = async (): Promise<void> => {
  // We keep the existing tickers for the duration of the session. If the
  // load failed or some prices are missing, a retry is already scheduled.
  if (get(tickersStore) !== undefined) return;

  if (isNullish(initialLoad)) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    retries = 0;
    quotes = {};
    initialLoad = loadTickersWithRetry().finally(() => {
      initialLoad = undefined;
    });
  }
  await initialLoad;
};
