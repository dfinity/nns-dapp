import * as nnsDappApi from "$lib/api/nns-dapp.api";
import * as proposalsApi from "$lib/api/proposals.api";
import * as snsApi from "$lib/api/sns.api";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { icpSwapTickersStore } from "$lib/stores/icp-swap.store";
import LaunchpadPage from "$routes/(app)/(nns)/launchpad/+page.svelte";
import { mockIdentity, resetIdentity } from "$tests/mocks/auth.store.mock";
import {
  mockSnsSwapCommitment,
  principal,
} from "$tests/mocks/sns-projects.mock";
import { mockIcpUsdExchangeRate } from "$tests/mocks/usd-exchange-rates.mock";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import { Launchpad2Po } from "$tests/page-objects/Launchpad2.page-object";
import { setSnsProjects } from "$tests/utils/sns.test-utils";
import { runResolvedPromises } from "$tests/utils/timers.test-utils";
import { SnsSwapLifecycle } from "@icp-sdk/canisters/sns";
import { AnonymousIdentity } from "@icp-sdk/core/agent";
import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import { get } from "svelte/store";

describe("Launchpad page", () => {
  const renderPage = async () => {
    const { container } = render(LaunchpadPage);
    await runResolvedPromises();
    await tick();
    return Launchpad2Po.under(new JestPageObjectElement(container));
  };

  beforeEach(() => {
    vi.spyOn(nnsDappApi, "queryUsdExchangeRates").mockResolvedValue([
      mockIcpUsdExchangeRate(10),
    ]);
    vi.spyOn(proposalsApi, "queryProposals").mockResolvedValue([]);
  });

  it("should load tickers", async () => {
    expect(get(icpSwapTickersStore)).toBeUndefined();
    expect(nnsDappApi.queryUsdExchangeRates).toBeCalledTimes(0);

    await renderPage();

    const expectedTickersStore = {
      [LEDGER_CANISTER_ID.toText()]: 10,
    };

    expect(get(icpSwapTickersStore)).toEqual(expectedTickersStore);
    expect(nnsDappApi.queryUsdExchangeRates).toBeCalledTimes(1);
  });

  it("should load Swap commitments after login", async () => {
    const sns1RootCanisterId = principal(1);
    const sns2RootCanisterId = principal(2);
    setSnsProjects([
      {
        rootCanisterId: sns1RootCanisterId,
        lifecycle: SnsSwapLifecycle.Open,
      },
      {
        rootCanisterId: sns2RootCanisterId,
        lifecycle: SnsSwapLifecycle.Adopted,
      },
    ]);

    const querySnsSwapCommitmentSpy = vi
      .spyOn(snsApi, "querySnsSwapCommitment")
      .mockResolvedValue(mockSnsSwapCommitment(principal(1)));

    await renderPage();

    expect(querySnsSwapCommitmentSpy).toBeCalledTimes(0);

    resetIdentity();
    await runResolvedPromises();

    expect(querySnsSwapCommitmentSpy).toBeCalledTimes(4);
    expect(querySnsSwapCommitmentSpy).toHaveBeenCalledWith({
      certified: false,
      identity: mockIdentity,
      rootCanisterId: sns1RootCanisterId.toText(),
    });
    expect(querySnsSwapCommitmentSpy).toHaveBeenCalledWith({
      certified: true,
      identity: mockIdentity,
      rootCanisterId: sns1RootCanisterId.toText(),
    });
    expect(querySnsSwapCommitmentSpy).toHaveBeenCalledWith({
      certified: false,
      identity: mockIdentity,
      rootCanisterId: sns2RootCanisterId.toText(),
    });
    expect(querySnsSwapCommitmentSpy).toHaveBeenCalledWith({
      certified: true,
      identity: mockIdentity,
      rootCanisterId: sns2RootCanisterId.toText(),
    });
  });

  it("should load sns proposals", async () => {
    await renderPage();

    expect(proposalsApi.queryProposals).toBeCalledTimes(1);
    expect(proposalsApi.queryProposals).toHaveBeenCalledWith({
      certified: false,
      identity: new AnonymousIdentity(),
      beforeProposal: undefined,
      includeStatus: [1],
      includeTopics: [14],
      omitLargeFields: false,
    });
  });
});
