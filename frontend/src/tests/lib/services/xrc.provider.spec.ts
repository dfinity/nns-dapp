import * as nnsDappApi from "$lib/api/nns-dapp.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { xrcTickerProvider } from "$lib/services/xrc.provider";
import { ProviderErrors } from "$lib/types/tickers";
import { nowInSeconds } from "$lib/utils/date.utils";
import { mockIcpUsdExchangeRate } from "$tests/mocks/usd-exchange-rates.mock";

describe("xrc.provider", () => {
  it("should return the ICP price in USD", async () => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      {
        symbol: "ICP",
        rate: 1_568_000_310n,
        decimals: 9,
        timestamp_seconds: BigInt(nowInSeconds() - 5 * 60),
      },
    ]);

    expect(await xrcTickerProvider()).toEqual({
      [LEDGER_CANISTER_ID.toText()]: 1.56800031,
    });
  });

  it("should ignore rates of other assets", async () => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      { ...mockIcpUsdExchangeRate(), symbol: "BTC" },
      mockIcpUsdExchangeRate(2.5),
    ]);

    expect(await xrcTickerProvider()).toEqual({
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
