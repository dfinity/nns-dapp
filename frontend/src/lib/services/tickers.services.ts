import {
  XRC_PRICED_LEDGER_IDS,
  xrcTickerProvider,
} from "$lib/services/xrc.provider";
import { tickerProviderStore } from "$lib/stores/ticker-provider.store";
import { tickersStore } from "$lib/stores/tickers.store";
import {
  TickersProviders,
  type ProviderLoader,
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

const hasAllPrices = (data: TickersStoreData): boolean =>
  nonNullish(data) &&
  data !== "error" &&
  XRC_PRICED_LEDGER_IDS.every((ledgerId) => nonNullish(data[ledgerId]));

const fetchTickers = async (): Promise<boolean> => {
  for (const p of providers) {
    try {
      const provider = providersLoaders.get(p);
      if (isNullish(provider)) continue;

      const tickers = await provider();
      const previous = get(tickersStore);

      tickerProviderStore.set(p);
      // A retry adds the new prices and keeps the prices of an earlier load.
      tickersStore.set(
        isNullish(previous) || previous === "error"
          ? tickers
          : { ...previous, ...tickers }
      );
      return true;
    } catch (error) {
      console.error(error);
    }
  }
  return false;
};

const loadTickersWithRetry = async (): Promise<void> => {
  const loaded = await fetchTickers();

  // If all providers failed and no earlier load has prices, set error state.
  const current = get(tickersStore);
  if (!loaded && (isNullish(current) || current === "error")) {
    tickerProviderStore.set(undefined);
    tickersStore.set("error");
  }

  // Retry also when some prices are missing, and keep the prices we have.
  if (hasAllPrices(get(tickersStore))) {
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
    initialLoad = loadTickersWithRetry().finally(() => {
      initialLoad = undefined;
    });
  }
  await initialLoad;
};
