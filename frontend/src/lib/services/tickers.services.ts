import { xrcTickerProvider } from "$lib/services/xrc.provider";
import { tickerProviderStore } from "$lib/stores/ticker-provider.store";
import { tickersStore } from "$lib/stores/tickers.store";
import { TickersProviders, type ProviderLoader } from "$lib/types/tickers";
import { isNullish } from "@dfinity/utils";
import { get } from "svelte/store";

export const providers: TickersProviders[] = [TickersProviders.XRC];
const providersLoaders = new Map<TickersProviders, ProviderLoader>([
  [TickersProviders.XRC, xrcTickerProvider],
]);

// The canister can return an old rate or no rate for a short time, for
// example after an upgrade. It gets a new rate every 5 minutes.
const FIRST_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_DELAY_MS = 5 * 60_000;
const MAX_RETRIES = 10;

let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
// Callers that start at the same time share one load and one retry chain.
let initialLoad: Promise<void> | undefined;

const fetchTickers = async (): Promise<boolean> => {
  for (const p of providers) {
    try {
      const provider = providersLoaders.get(p);
      if (isNullish(provider)) continue;

      const tickers = await provider();

      tickerProviderStore.set(p);
      tickersStore.set(tickers);
      return true;
    } catch (error) {
      console.error(error);
    }
  }
  return false;
};

const loadTickersWithRetry = async (): Promise<void> => {
  if (await fetchTickers()) {
    retries = 0;
    return;
  }

  // If all providers failed, set error state.
  tickerProviderStore.set(undefined);
  tickersStore.set("error");

  if (retries >= MAX_RETRIES) return;

  const delay = Math.min(
    FIRST_RETRY_DELAY_MS * 2 ** retries,
    MAX_RETRY_DELAY_MS
  );
  retries++;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    // Something else set the tickers in the meantime.
    if (get(tickersStore) !== "error") return;
    loadTickersWithRetry();
  }, delay);
};

export const loadTickers = async (): Promise<void> => {
  // We keep the existing tickers for the duration of the session. If the
  // load failed, a retry is already scheduled.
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
