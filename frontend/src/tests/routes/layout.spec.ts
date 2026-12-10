import * as nnsDappApi from "$lib/api/nns-dapp.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { StoreLocalStorageKey } from "$lib/constants/stores.constants";
import { initAppPrivateDataProxy } from "$lib/proxy/app.services.proxy";
import * as analytics from "$lib/services/analytics.services";
import { initAuthWorker } from "$lib/services/worker-auth.services";

import { toastsStore } from "$lib/gix";
import { icpSwapTickersStore } from "$lib/stores/icp-swap.store";
import { stakingRewardsStore } from "$lib/stores/staking-rewards.store";
import App from "$routes/+layout.svelte";
import { resetIdentity, setNoIdentity } from "$tests/mocks/auth.store.mock";
import { mockIcpUsdExchangeRate } from "$tests/mocks/usd-exchange-rates.mock";
import { HighlightPo } from "$tests/page-objects/Highlight.page-object";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import { runResolvedPromises } from "$tests/utils/timers.test-utils";
import { render } from "@testing-library/svelte";
import { get } from "svelte/store";

vi.mock("$lib/services/worker-auth.services", () => ({
  initAuthWorker: vi.fn(() =>
    Promise.resolve({
      syncAuthIdle: () => {
        // Do nothing
      },
    })
  ),
}));

vi.mock("$lib/services/app.services", () => ({
  initApp: vi.fn(() => Promise.resolve()),
}));

vi.mock("$lib/proxy/app.services.proxy");

describe("Layout", () => {
  beforeEach(() => {
    setNoIdentity();
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      mockIcpUsdExchangeRate(10),
    ]);
  });

  it("should remove expired transfer attempts", async () => {
    const itemKey = `${StoreLocalStorageKey.TransferAttempts}:expired`;
    localStorage.setItem(itemKey, "1");
    // The cleanup runs only with a Web Lock.
    Object.defineProperty(navigator, "locks", {
      value: {
        request: async (_name: string, update: () => unknown) => update(),
      },
      configurable: true,
    });

    render(App);
    await runResolvedPromises();
    delete (navigator as { locks?: unknown }).locks;

    expect(localStorage.getItem(itemKey)).toBeNull();
  });

  it("should init the app after sign in", async () => {
    expect(initAppPrivateDataProxy).not.toHaveBeenCalled();

    render(App);

    resetIdentity();
    await runResolvedPromises();

    expect(initAppPrivateDataProxy).toHaveBeenCalled();
  });

  it("should register auth worker sync after sign in", async () => {
    expect(initAuthWorker).not.toHaveBeenCalled();

    render(App);

    resetIdentity();
    await runResolvedPromises();

    expect(initAuthWorker).toHaveBeenCalled();
  });

  it("should reset toasts on sign in", async () => {
    const spy = vi.spyOn(toastsStore, "reset");
    expect(spy).not.toBeCalled();

    render(App);

    resetIdentity();
    await runResolvedPromises();

    expect(spy).toBeCalled();
  });

  it("should initialize analytics tracking on mount", async () => {
    const initAnalyticsSpy = vi.spyOn(analytics, "initAnalytics");

    expect(initAnalyticsSpy).not.toHaveBeenCalled();

    render(App);

    expect(initAnalyticsSpy).toHaveBeenCalledTimes(1);

    resetIdentity();
    await runResolvedPromises();

    expect(initAnalyticsSpy).toHaveBeenCalledTimes(1);
  });

  it("should load tickers", async () => {
    expect(get(icpSwapTickersStore)).toBeUndefined();
    expect(nnsDappApi.queryUsdExchangeRates).toBeCalledTimes(0);

    render(App);
    await runResolvedPromises();

    const expectedTickersStore = {
      [LEDGER_CANISTER_ID.toText()]: 10,
    };

    expect(get(icpSwapTickersStore)).toEqual(expectedTickersStore);
    expect(nnsDappApi.queryUsdExchangeRates).toBeCalledTimes(1);
  });

  it("should load Staking Rewards", async () => {
    expect(get(stakingRewardsStore)).toBeUndefined();

    render(App);
    await runResolvedPromises();

    expect(get(stakingRewardsStore)).toEqual({
      error: "Not authorized.",
      loading: false,
    });

    resetIdentity();
    await runResolvedPromises();

    expect(get(stakingRewardsStore)).toEqual({
      loading: true,
    });
  });

  it("should not show the Highlight component when signed out", async () => {
    setNoIdentity();
    const { container } = render(App);

    const po = HighlightPo.under(new JestPageObjectElement(container));

    expect(await po.isPresent()).toBe(false);
  });

  it("should show the Highlight component when signed in", async () => {
    resetIdentity();
    const { container } = render(App);

    const po = HighlightPo.under(new JestPageObjectElement(container));

    expect(await po.isPresent()).toBe(true);
  });
});
