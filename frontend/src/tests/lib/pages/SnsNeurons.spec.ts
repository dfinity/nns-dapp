import * as icrcLedgerApi from "$lib/api/icrc-ledger.api";
import * as snsGovernanceApi from "$lib/api/sns-governance.api";
import SnsNeurons from "$lib/pages/SnsNeurons.svelte";
import { stakingRewardsStore } from "$lib/stores/staking-rewards.store";
import { tickersStore } from "$lib/stores/tickers.store";
import { enumValues } from "$lib/utils/enum.utils";
import { page } from "$mocks/$app/stores";
import { mockIdentity, resetIdentity } from "$tests/mocks/auth.store.mock";
import { mockSnsMainAccount } from "$tests/mocks/sns-accounts.mock";
import { createMockSnsNeuron } from "$tests/mocks/sns-neurons.mock";
import {
  ledgerCanisterIdMock,
  rootCanisterIdMock,
} from "$tests/mocks/sns.api.mock";
import { SnsNeuronsPo } from "$tests/page-objects/SnsNeurons.page-object";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import { setSnsProjects } from "$tests/utils/sns.test-utils";
import { setTickers } from "$tests/utils/tickers.test-utils";
import { runResolvedPromises } from "$tests/utils/timers.test-utils";
import type { SnsGovernanceDid } from "@icp-sdk/canisters/sns";
import {
  SnsNeuronPermissionType,
  SnsSwapLifecycle,
  neuronSubaccount,
} from "@icp-sdk/canisters/sns";
import { render } from "@testing-library/svelte";
import { tick } from "svelte";

vi.mock("$lib/api/sns-governance.api");
vi.mock("$lib/api/sns-ledger.api");

describe("SnsNeurons", () => {
  const rootCanisterId = rootCanisterIdMock;
  const ledgerCanisterId = ledgerCanisterIdMock;
  const neuron1Stake = 200_000_000n;
  const neuron1 = createMockSnsNeuron({
    id: [1, 2, 3],
    stake: neuron1Stake,
  });
  const disbursedNeuronStake = 0n;
  const disbursedNeuron = createMockSnsNeuron({
    id: [1, 2, 5],
    stake: disbursedNeuronStake,
    maturity: 0n,
    stakedMaturity: 0n,
  });
  const neuronWithDisbursementInProgressOnly: SnsGovernanceDid.Neuron = {
    ...createMockSnsNeuron({
      id: [4, 6, 8],
      stake: 0n,
    }),
    maturity_e8s_equivalent: 0n,
    staked_maturity_e8s_equivalent: [0n],
    disburse_maturity_in_progress: [
      {
        amount_e8s: 100_000_000n,
      } as SnsGovernanceDid.DisburseMaturityInProgress,
    ],
  };
  const neuronNFStake = 400_000_000n;
  const neuronNF: SnsGovernanceDid.Neuron = {
    ...createMockSnsNeuron({
      id: [1, 2, 6],
      stake: neuronNFStake,
    }),
    source_nns_neuron_id: [123n],
  };
  const projectName = "Tetris";

  beforeEach(() => {
    page.mock({ data: { universe: rootCanisterId.toText() } });
    resetIdentity();
    vi.spyOn(icrcLedgerApi, "queryIcrcBalance").mockResolvedValue(
      mockSnsMainAccount.balanceUlps
    );

    setSnsProjects([
      {
        rootCanisterId,
        ledgerCanisterId,
        lifecycle: SnsSwapLifecycle.Committed,
        projectName,
      },
    ]);
    vi.spyOn(snsGovernanceApi, "getNeuronBalance").mockResolvedValue(0n);
  });

  const renderComponent = async () => {
    const { container } = render(SnsNeurons);
    await runResolvedPromises();
    await tick();
    return SnsNeuronsPo.under(new JestPageObjectElement(container));
  };

  describe("while loading", () => {
    beforeEach(() => {
      vi.spyOn(snsGovernanceApi, "querySnsNeurons").mockReturnValue(
        new Promise(() => {
          // Don't resolve the promise to keep the component in loading state.
        })
      );
    });

    it("should render a spinner", async () => {
      const po = await renderComponent();

      expect(await po.hasSpinner()).toBe(true);
    });

    it("should not render empty text", async () => {
      const po = await renderComponent();

      expect(await po.hasEmptyMessage()).toBe(false);
    });
  });

  describe("with normal neurons and neurons from CF", () => {
    beforeEach(() => {
      vi.spyOn(snsGovernanceApi, "querySnsNeurons").mockResolvedValue([
        neuron1,
        neuronNF,
      ]);
    });

    it("should render the neurons table", async () => {
      const po = await renderComponent();

      expect(await po.getNeuronsTablePo().isPresent()).toBe(true);
    });

    it("should render neurons table rows", async () => {
      const po = await renderComponent();

      const rows = await po.getNeuronsTablePo().getNeuronsTableRowPos();
      expect(rows).toHaveLength(2);
    });

    it("should not render empty text", async () => {
      const po = await renderComponent();

      expect(await po.hasEmptyMessage()).toBe(false);
    });

    it("should not render disbursed neurons", async () => {
      vi.spyOn(snsGovernanceApi, "querySnsNeurons").mockResolvedValue([
        neuron1,
        disbursedNeuron,
        neuronNF,
      ]);
      const po = await renderComponent();

      const rows = await po.getNeuronsTablePo().getNeuronsTableRowPos();
      expect(rows).toHaveLength(2);
    });

    it("should render neurons with disbursement in progress", async () => {
      vi.spyOn(snsGovernanceApi, "querySnsNeurons").mockResolvedValue([
        neuron1,
        neuronWithDisbursementInProgressOnly,
      ]);
      const po = await renderComponent();

      const rows = await po.getNeuronsTablePo().getNeuronsTableRowPos();
      expect(rows).toHaveLength(2);
    });

    it("should claim unclaimed neuron", async () => {
      setSnsProjects([
        {
          rootCanisterId,
          neuronMinimumStakeE8s: 50_000_000n,
        },
      ]);
      const unclaimedNeuronIndex1 = 0;
      const unclaimedNeuronIndex2 = 1;
      const unclaimedNeuronSubaccount1 = neuronSubaccount({
        controller: mockIdentity.getPrincipal(),
        index: unclaimedNeuronIndex1,
      });
      const unclaimedNeuronSubaccount2 = neuronSubaccount({
        controller: mockIdentity.getPrincipal(),
        index: unclaimedNeuronIndex2,
      });
      const unclaimedNeuronId1: SnsGovernanceDid.NeuronId = {
        id: unclaimedNeuronSubaccount1,
      };
      const unclaimedNeuronId2: SnsGovernanceDid.NeuronId = {
        id: unclaimedNeuronSubaccount2,
      };
      const unclaimedNeuron1 = createMockSnsNeuron({
        id: Array.from(unclaimedNeuronId1.id),
        permissions: [
          {
            principal: [mockIdentity.getPrincipal()],
            permission_type: Int32Array.from(
              enumValues(SnsNeuronPermissionType)
            ),
          },
        ],
      });

      const spyGetNeuronBalance = vi
        .spyOn(snsGovernanceApi, "getNeuronBalance")
        .mockResolvedValueOnce(100_000_000n)
        .mockResolvedValueOnce(0n);
      const spyClaimNeuron = vi
        .spyOn(snsGovernanceApi, "claimNeuron")
        .mockResolvedValue(unclaimedNeuronId1);
      vi.spyOn(snsGovernanceApi, "getSnsNeuron").mockResolvedValue(
        unclaimedNeuron1
      );

      expect(spyGetNeuronBalance).toBeCalledTimes(0);

      await renderComponent();
      await runResolvedPromises();

      expect(spyGetNeuronBalance).toBeCalledTimes(2);
      expect(spyGetNeuronBalance).toBeCalledWith({
        rootCanisterId,
        neuronId: unclaimedNeuronId1,
        certified: false,
        identity: mockIdentity,
      });
      expect(spyGetNeuronBalance).toBeCalledWith({
        rootCanisterId,
        neuronId: unclaimedNeuronId2,
        certified: false,
        identity: mockIdentity,
      });
      expect(spyClaimNeuron).toBeCalledTimes(1);
      expect(spyClaimNeuron).toBeCalledWith({
        rootCanisterId,
        subaccount: unclaimedNeuronSubaccount1,
        memo: BigInt(unclaimedNeuronIndex1),
        controller: mockIdentity.getPrincipal(),
        identity: mockIdentity,
      });
    });

    it("should provide USD prices", async () => {
      setTickers({
        [ledgerCanisterId.toText()]: 0.1,
      });

      const po = await renderComponent();

      const rows = await po.getNeuronsTablePo().getNeuronsTableRowPos();
      // We have a stake of 4 and 2 in the neurons and each token is $0.10.
      expect(await rows[0].getStakeInUsd()).toBe("$0.40");
      expect(await rows[1].getStakeInUsd()).toBe("$0.20");
    });

    it("should show total USD value banner", async () => {
      const po = await renderComponent();

      expect(await po.getUsdValueBannerPo().isPresent()).toBe(true);
    });

    it("should show total stake in USD", async () => {
      setTickers({
        [ledgerCanisterId.toText()]: 0.1,
      });

      const po = await renderComponent();

      expect(await po.getUsdValueBannerPo().isPresent()).toBe(true);
      // We have a stake of 4 and 2 in the neurons, for a total of 6
      // and each token is $0.10.
      expect(await po.getUsdValueBannerPo().getPrimaryAmount()).toBe("$0.60");
      expect(
        await po.getUsdValueBannerPo().getTotalsTooltipIconPo().isPresent()
      ).toBe(false);
    });

    it("should not show the total USD value banner if the token has no price", async () => {
      setTickers({
        // No price for the SNS token.
        [ledgerCanisterId.toText()]: undefined,
      });

      const po = await renderComponent();

      expect(await po.getUsdValueBannerPo().isPresent()).toBe(false);
      expect(await po.getNeuronsTablePo().isPresent()).toBe(true);
    });

    it("should show absent total stake in USD if the prices failed to load", async () => {
      tickersStore.set("error");

      const po = await renderComponent();

      expect(await po.getUsdValueBannerPo().isPresent()).toBe(true);
      expect(await po.getUsdValueBannerPo().getPrimaryAmount()).toBe("$-/-");
    });

    it("should display neuron APY", async () => {
      const neuronIdString = "010206";
      stakingRewardsStore.set({
        loading: false,
        rewardBalanceUSD: 100,
        rewardEstimateWeekUSD: 10,
        stakingPower: 1,
        stakingPowerUSD: 1,
        icpOnly: {
          maturityBalance: 1,
          maturityEstimateWeek: 1,
          stakingPower: 1,
        },
        apy: new Map([
          [
            rootCanisterId.toText(),
            {
              cur: 0.1,
              max: 0.2,
              neurons: new Map([[neuronIdString, { cur: 0.01, max: 0.5 }]]),
            },
          ],
        ]),
      });

      const po = await renderComponent();
      const rows = await po.getNeuronsTablePo().getNeuronsTableRowPos();
      expect(await rows[0].getNeuronId()).toBe(neuronIdString);
      expect(await rows[0].getCurrentApy()).toBe("1.00%");
      expect(await rows[0].getMaxApy()).includes("50.00%");
    });
  });

  describe("no neurons", () => {
    beforeEach(() => {
      vi.spyOn(snsGovernanceApi, "querySnsNeurons").mockResolvedValue([]);
    });

    it("should not render the neurons table", async () => {
      const po = await renderComponent();

      expect(await po.getNeuronsTablePo().isPresent()).toBe(false);
    });

    it("should render empty text if no neurons", async () => {
      const po = await renderComponent();

      expect(await po.hasEmptyMessage()).toBe(true);
    });
  });
});
