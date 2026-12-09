import TotalAssetsCard from "$lib/components/portfolio/TotalAssetsCard.svelte";
import { TickersProviders } from "$lib/types/tickers";
import en from "$tests/mocks/i18n.mock";
import { TotalAssetsCardPo } from "$tests/page-objects/TotalAssetsCard.page-object";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import { render } from "$tests/utils/svelte.test-utils";
import {
  setIcpPrice,
  setTickersProvider,
} from "$tests/utils/tickers.test-utils";

describe("TotalAssetsCard", () => {
  const renderComponent = ({
    usdAmount,
    hasUnpricedTokens,
    isLoading,
    isFullWidth,
  }: {
    usdAmount: number;
    hasUnpricedTokens?: boolean;
    isLoading?: boolean;
    isFullWidth?: boolean;
  }) => {
    const { container } = render(TotalAssetsCard, {
      usdAmount,
      hasUnpricedTokens,
      isLoading,
      isFullWidth,
    });
    return TotalAssetsCardPo.under(new JestPageObjectElement(container));
  };

  it("should display the USD amount as absent", async () => {
    const usdAmount = undefined;
    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });

    expect(await po.getPrimaryAmount()).toEqual("$-/-");
  });

  it("should display the USD amount", async () => {
    const usdAmount = 50;
    const icpPrice = 10;

    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });

    expect(await po.getPrimaryAmount()).toEqual("$50.00");
  });

  it("should display the ICP amount", async () => {
    const usdAmount = 50;
    const icpPrice = 10;

    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });

    expect(await po.getSecondaryAmount()).toEqual("5.00 ICP");
  });

  it("should display the ICP amount as absent without exchange rates", async () => {
    const usdAmount = 50;
    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });

    expect(await po.getSecondaryAmount()).toEqual("-/- ICP");
  });

  it("should display the ICP price", async () => {
    const usdAmount = 50;
    const icpPrice = 10;

    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });

    expect(await po.getIcpPrice()).toEqual("10.00");
  });

  it("should display the ICP price as absent without exchange rates", async () => {
    const usdAmount = 50;
    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });

    expect(await po.getIcpPrice()).toEqual("-/-");
  });

  it("should display the ICP price in the tooltip", async () => {
    const usdAmount = 50;
    const icpPrice = 10;

    setTickersProvider(TickersProviders.XRC);
    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });
    const message = `1 ICP = $10.00Token prices are given in USD and based on data provided by the Exchange Rate Canister (XRC).`;

    expect(await po.getIcpExchangeRatePo().getTooltipText()).toBe(message);
  });

  it("should not have an error by default", async () => {
    const usdAmount = 50;
    const icpPrice = 10;

    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });

    expect(await po.hasError()).toBe(false);
  });

  it("should have an error without ICP price", async () => {
    const usdAmount = 50;
    const icpPrice = 0;

    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens: false });
    const message = en.accounts.token_price_error;

    expect(await po.hasError()).toBe(true);
    expect(await po.getIcpExchangeRatePo().getTooltipText()).toEqual(message);
  });

  it("should show a tooltip about unpriced tokens", async () => {
    const hasUnpricedTokens = true;
    const usdAmount = 50;
    const icpPrice = 10;

    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens });

    expect(await po.getTotalsTooltipIconPo().isPresent()).toBe(
      hasUnpricedTokens
    );
  });

  it("should not show a tooltip about unpriced tokens", async () => {
    const hasUnpricedTokens = false;
    const usdAmount = 50;
    const icpPrice = 10;

    setIcpPrice(icpPrice);

    const po = renderComponent({ usdAmount, hasUnpricedTokens });

    expect(await po.getTotalsTooltipIconPo().isPresent()).toBe(
      hasUnpricedTokens
    );
  });

  it("should show a spinner instead of the USD price and a placeholder text for the ICP", async () => {
    const isLoading = true;
    const usdAmount = undefined;
    const hasUnpricedTokens = true;

    const po = renderComponent({
      usdAmount,
      isLoading,
      hasUnpricedTokens,
    });

    expect(await po.hasSpinner()).toEqual(true);
    expect(await po.getPrimaryAmount()).toBeNull();
    expect(await po.getSecondaryAmount()).toEqual("-/- ICP");
    expect(await po.getTotalsTooltipIconPo().isPresent()).toBe(false);
  });

  it("should not show a spinner", async () => {
    const isLoading = false;
    const usdAmount = undefined;

    const po = renderComponent({
      usdAmount,
      isLoading,
    });

    expect(await po.hasSpinner()).toEqual(false);
  });

  it("should apply full-width class when isFullWidth is true", async () => {
    const isFullWidth = true;
    const usdAmount = 50;

    const po = renderComponent({ usdAmount, isFullWidth });

    expect(await po.isFullWidth()).toBe(true);
  });

  it("should not apply full-width class when isFullWidth is false", async () => {
    const isFullWidth = false;
    const usdAmount = 50;

    const po = renderComponent({ usdAmount, isFullWidth });

    expect(await po.isFullWidth()).toBe(false);
  });
});
