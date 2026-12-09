import * as nnsDappApi from "$lib/api/nns-dapp.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { CKUSDT_LEDGER_CANISTER_ID_TEXT } from "$lib/constants/ck-canister-ids.constants";
import { CKBTC_LEDGER_CANISTER_ID } from "$lib/constants/ckbtc-canister-ids.constants";
import { CKETH_LEDGER_CANISTER_ID } from "$lib/constants/cketh-canister-ids.constants";
import { CKUSDC_LEDGER_CANISTER_ID } from "$lib/constants/ckusdc-canister-ids.constants";
import { xrcTickerProvider } from "$lib/services/xrc.provider";
import { ProviderErrors, type TickerQuotes } from "$lib/types/tickers";
import { nowInSeconds } from "$lib/utils/date.utils";
import {
  mockIcpUsdExchangeRate,
  mockUsdExchangeRate,
} from "$tests/mocks/usd-exchange-rates.mock";

describe("xrc.provider", () => {
  const pricesOf = (quotes: TickerQuotes) =>
    Object.fromEntries(
      Object.entries(quotes).map(([ledgerId, { price }]) => [ledgerId, price])
    );

  it("should return the ICP price in USD and its timestamp", async () => {
    const timestampSeconds = nowInSeconds() - 5 * 60;
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      {
        symbol: "ICP",
        rate: 1_568_000_310n,
        decimals: 9,
        timestamp_seconds: BigInt(timestampSeconds),
      },
    ]);

    expect(await xrcTickerProvider()).toEqual({
      [LEDGER_CANISTER_ID.toText()]: { price: 1.56800031, timestampSeconds },
    });
  });

  it("should return the prices of the ck tokens", async () => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      mockIcpUsdExchangeRate(2.5),
      mockUsdExchangeRate("BTC", 91_234.56),
      mockUsdExchangeRate("ETH", 3_210.5),
      mockUsdExchangeRate("USDC", 0.9998),
      mockUsdExchangeRate("USDT", 1.0001),
    ]);

    expect(pricesOf(await xrcTickerProvider())).toEqual({
      [LEDGER_CANISTER_ID.toText()]: 2.5,
      [CKBTC_LEDGER_CANISTER_ID.toText()]: 91_234.56,
      [CKETH_LEDGER_CANISTER_ID.toText()]: 3_210.5,
      [CKUSDC_LEDGER_CANISTER_ID.toText()]: 0.9998,
      [CKUSDT_LEDGER_CANISTER_ID_TEXT]: 1.0001,
    });
  });

  it("should ignore unknown symbols and invalid ck rates", async () => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      mockIcpUsdExchangeRate(2.5),
      mockUsdExchangeRate("DOGE", 0.1),
      mockUsdExchangeRate("BTC", 0),
      {
        ...mockUsdExchangeRate("ETH", 3_210.5),
        timestamp_seconds: BigInt(nowInSeconds() - 60 * 60 - 1),
      },
    ]);

    expect(pricesOf(await xrcTickerProvider())).toEqual({
      [LEDGER_CANISTER_ID.toText()]: 2.5,
    });
  });

  it("should throw if there is no ICP rate", async () => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([]);

    await expect(xrcTickerProvider()).rejects.toThrow(ProviderErrors.NO_DATA);
  });

  it("should throw if the ICP rate is older than one hour", async () => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      {
        ...mockIcpUsdExchangeRate(),
        timestamp_seconds: BigInt(nowInSeconds() - 60 * 60 - 1),
      },
    ]);

    await expect(xrcTickerProvider()).rejects.toThrow(
      ProviderErrors.EXPIRED_ICP_PRICE
    );
  });

  it("should throw if the ICP rate is zero", async () => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      mockIcpUsdExchangeRate(0),
    ]);

    await expect(xrcTickerProvider()).rejects.toThrow(
      ProviderErrors.INVALID_ICP_PRICE
    );
  });
});
