import * as nnsDappApi from "$lib/api/nns-dapp.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { CKUSDC_LEDGER_CANISTER_ID } from "$lib/constants/ckusdc-canister-ids.constants";
import { loadTickers } from "$lib/services/tickers.services";
import { tickerProviderStore } from "$lib/stores/ticker-provider.store";
import { tickersStore } from "$lib/stores/tickers.store";
import { TickersProviders, type TickersData } from "$lib/types/tickers";
import { mockIcpUsdExchangeRate } from "$tests/mocks/usd-exchange-rates.mock";
import { get } from "svelte/store";

describe("tickers.services", () => {
  let queryUsdExchangeRatesSpy;

  beforeEach(() => {
    vi.spyOn(console, "error").mockReturnValue();

    queryUsdExchangeRatesSpy = vi
      .spyOn(nnsDappApi, "queryUsdExchangeRates")
      .mockResolvedValue([mockIcpUsdExchangeRate(1.568)]);
  });

  it("should load tickers from provider and set them in the store", async () => {
    expect(get(tickersStore)).toBeUndefined();
    expect(get(tickerProviderStore)).toBeUndefined();

    await loadTickers();

    expect(get(tickersStore)).toEqual({
      [LEDGER_CANISTER_ID.toText()]: 1.568,
    });
    expect(get(tickerProviderStore)).toBe(TickersProviders.XRC);
  });

  it("should not load tickers if they are already loaded", async () => {
    const existingTickers: TickersData = {
      [LEDGER_CANISTER_ID.toText()]: 10,
      [CKUSDC_LEDGER_CANISTER_ID.toText()]: 1,
    };

    tickersStore.set(existingTickers);

    await loadTickers();

    expect(get(tickersStore)).toEqual(existingTickers);
    expect(queryUsdExchangeRatesSpy).not.toHaveBeenCalled();
  });

  it("should set error state when provider fails", async () => {
    queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));

    expect(get(tickersStore)).toBeUndefined();
    expect(get(tickerProviderStore)).toBeUndefined();

    await loadTickers();

    expect(get(tickersStore)).toBe("error");
    expect(get(tickerProviderStore)).toBeUndefined();
  });
});
