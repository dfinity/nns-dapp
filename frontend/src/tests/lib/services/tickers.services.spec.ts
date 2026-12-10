import * as nnsDappApi from "$lib/api/nns-dapp.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { CKUSDT_LEDGER_CANISTER_ID_TEXT } from "$lib/constants/ck-canister-ids.constants";
import { CKBTC_LEDGER_CANISTER_ID } from "$lib/constants/ckbtc-canister-ids.constants";
import { CKETH_LEDGER_CANISTER_ID } from "$lib/constants/cketh-canister-ids.constants";
import { CKUSDC_LEDGER_CANISTER_ID } from "$lib/constants/ckusdc-canister-ids.constants";
import { loadTickers } from "$lib/services/tickers.services";
import { tickerProviderStore } from "$lib/stores/ticker-provider.store";
import { tickersStore } from "$lib/stores/tickers.store";
import { TickersProviders, type TickersData } from "$lib/types/tickers";
import {
  mockIcpUsdExchangeRate,
  mockUsdExchangeRate,
} from "$tests/mocks/usd-exchange-rates.mock";
import { get } from "svelte/store";

describe("tickers.services", () => {
  const allRates = [
    mockIcpUsdExchangeRate(1.568),
    mockUsdExchangeRate("BTC", 91_000),
    mockUsdExchangeRate("ETH", 3_100),
    mockUsdExchangeRate("USDC", 1),
    mockUsdExchangeRate("USDT", 1),
  ];
  const allTickers: TickersData = {
    [LEDGER_CANISTER_ID.toText()]: 1.568,
    [CKBTC_LEDGER_CANISTER_ID.toText()]: 91_000,
    [CKETH_LEDGER_CANISTER_ID.toText()]: 3_100,
    [CKUSDC_LEDGER_CANISTER_ID.toText()]: 1,
    [CKUSDT_LEDGER_CANISTER_ID_TEXT]: 1,
  };

  let queryUsdExchangeRatesSpy;

  beforeEach(() => {
    vi.spyOn(console, "error").mockReturnValue();

    queryUsdExchangeRatesSpy = vi
      .spyOn(nnsDappApi, "queryUsdExchangeRates")
      .mockResolvedValue(allRates);
  });

  it("should load tickers from provider and set them in the store", async () => {
    expect(get(tickersStore)).toBeUndefined();
    expect(get(tickerProviderStore)).toBeUndefined();

    await loadTickers();

    expect(get(tickersStore)).toEqual(allTickers);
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

  describe("retry", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("should not retry when every price is loaded", async () => {
      await loadTickers();
      await vi.runAllTimersAsync();

      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(1);
    });

    it("should retry with backoff until the provider returns the rates", async () => {
      queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));

      await loadTickers();
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(1);
      expect(get(tickersStore)).toBe("error");

      await vi.advanceTimersByTimeAsync(30_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(2);

      // The next delay is twice as long.
      await vi.advanceTimersByTimeAsync(30_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(2);

      queryUsdExchangeRatesSpy.mockResolvedValue(allRates);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(3);
      expect(get(tickersStore)).toEqual(allTickers);
      expect(get(tickerProviderStore)).toBe(TickersProviders.XRC);

      await vi.runAllTimersAsync();
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(3);
    });

    it("should keep the loaded prices and retry the missing ones", async () => {
      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockIcpUsdExchangeRate(1.568),
      ]);

      await loadTickers();
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.568,
      });

      queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(2);
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.568,
      });

      queryUsdExchangeRatesSpy.mockResolvedValue(allRates);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(3);
      expect(get(tickersStore)).toEqual(allTickers);

      await vi.runAllTimersAsync();
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(3);
    });

    it("should add the prices of each retry to the loaded prices", async () => {
      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockIcpUsdExchangeRate(1.568),
        mockUsdExchangeRate("BTC", 91_000),
      ]);

      await loadTickers();

      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockIcpUsdExchangeRate(1.6),
        mockUsdExchangeRate("ETH", 3_100),
      ]);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(2);
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.6,
        [CKBTC_LEDGER_CANISTER_ID.toText()]: 91_000,
        [CKETH_LEDGER_CANISTER_ID.toText()]: 3_100,
      });

      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockIcpUsdExchangeRate(1.6),
        mockUsdExchangeRate("USDC", 1),
        mockUsdExchangeRate("USDT", 1),
      ]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(get(tickersStore)).toEqual({
        ...allTickers,
        [LEDGER_CANISTER_ID.toText()]: 1.6,
      });

      await vi.runAllTimersAsync();
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(3);
    });

    it("should drop a price that expires between retries", async () => {
      // The rate becomes older than one hour before the first retry.
      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockIcpUsdExchangeRate(1.568),
        mockUsdExchangeRate("BTC", 91_000, 60 * 60 - 10),
      ]);

      await loadTickers();
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.568,
        [CKBTC_LEDGER_CANISTER_ID.toText()]: 91_000,
      });

      queryUsdExchangeRatesSpy.mockResolvedValue(
        allRates.filter(({ symbol }) => symbol !== "BTC")
      );
      await vi.advanceTimersByTimeAsync(30_000);
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.568,
        [CKETH_LEDGER_CANISTER_ID.toText()]: 3_100,
        [CKUSDC_LEDGER_CANISTER_ID.toText()]: 1,
        [CKUSDT_LEDGER_CANISTER_ID_TEXT]: 1,
      });

      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockIcpUsdExchangeRate(1.568),
        mockUsdExchangeRate("BTC", 92_000),
      ]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(3);
      expect(get(tickersStore)).toEqual({
        ...allTickers,
        [CKBTC_LEDGER_CANISTER_ID.toText()]: 92_000,
      });

      await vi.runAllTimersAsync();
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(3);
    });

    it("should drop an expired price after a failed retry", async () => {
      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockIcpUsdExchangeRate(1.568),
        mockUsdExchangeRate("BTC", 91_000, 60 * 60 - 10),
      ]);

      await loadTickers();
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.568,
        [CKBTC_LEDGER_CANISTER_ID.toText()]: 91_000,
      });

      queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(2);
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.568,
      });
      expect(get(tickerProviderStore)).toBe(TickersProviders.XRC);
    });

    it("should set error state when the ICP price expires and a retry fails", async () => {
      queryUsdExchangeRatesSpy.mockResolvedValue([
        mockUsdExchangeRate("ICP", 1.568, 60 * 60 - 10),
      ]);

      await loadTickers();
      expect(get(tickersStore)).toEqual({
        [LEDGER_CANISTER_ID.toText()]: 1.568,
      });

      queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(get(tickersStore)).toBe("error");
      expect(get(tickerProviderStore)).toBeUndefined();
    });

    it("should stop after 10 retries", async () => {
      queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));

      await loadTickers();
      await vi.runAllTimersAsync();

      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(11);
      expect(get(tickersStore)).toBe("error");
    });

    it("should share one load and one retry chain between concurrent callers", async () => {
      queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));

      await Promise.all([loadTickers(), loadTickers()]);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(30_000);
      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(2);
    });

    it("should not load again while a retry is scheduled", async () => {
      queryUsdExchangeRatesSpy.mockRejectedValue(new Error("error"));

      await loadTickers();
      await loadTickers();

      expect(queryUsdExchangeRatesSpy).toHaveBeenCalledTimes(1);
    });
  });
});
