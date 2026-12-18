import { OWN_CANISTER_ID_TEXT } from "$lib/constants/canister-ids.constants";
import type { FailedActionableSnsesStoreData } from "$lib/stores/actionable-sns-proposals.store";
import type { TableNeuron } from "$lib/types/neurons-table";
import type { TableProject } from "$lib/types/staking";
import type { TickersStoreData } from "$lib/types/tickers";
import type { Universe } from "$lib/types/universe";
import { buildNeuronsUrl } from "$lib/utils/navigation.utils";
import {
  neuronAvailableMaturity,
  neuronStake,
  neuronStakedMaturity,
  hasValidStake as nnsHasValidStake,
} from "$lib/utils/neuron.utils";
import {
  getSnsNeuronAvailableMaturity,
  getSnsNeuronStake,
  getSnsNeuronStakedMaturity,
  hasValidStake as snsHasValidStake,
} from "$lib/utils/sns-neuron.utils";
import {
  createAscendingComparator,
  createDescendingComparator,
  mergeComparators,
} from "$lib/utils/sort.utils";
import {
  isStakingRewardDataReady,
  type StakingRewardResult,
} from "$lib/utils/staking-rewards.utils";
import {
  FailedTokenAmount,
  UnavailableTokenAmount,
  getUsdValueFromTickers,
} from "$lib/utils/token.utils";
import { getLedgerCanisterIdFromUniverse } from "$lib/utils/universe.utils";
import {
  ICPToken,
  TokenAmountV2,
  asNonNullish,
  isNullish,
  nonNullish,
  type Token,
} from "@dfinity/utils";
import type { NeuronInfo } from "@icp-sdk/canisters/nns";
import type { SnsGovernanceDid } from "@icp-sdk/canisters/sns";

const getNnsNeuronAggregateInfo = (
  nnsNeurons: NeuronInfo[] | undefined
): {
  neuronCount: number | undefined;
  stake: bigint | undefined;
  availableMaturity: bigint | undefined;
  stakedMaturity: bigint | undefined;
} => {
  const neurons = nnsNeurons?.filter(nnsHasValidStake);
  const stake = neurons?.reduce((acc, neuron) => acc + neuronStake(neuron), 0n);
  const availableMaturity = neurons?.reduce(
    (acc, neuron) => acc + neuronAvailableMaturity(neuron),
    0n
  );
  const stakedMaturity = neurons?.reduce(
    (acc, neuron) => acc + neuronStakedMaturity(neuron),
    0n
  );
  return {
    neuronCount: neurons?.length,
    stake,
    availableMaturity,
    stakedMaturity,
  };
};

const getSnsNeuronAggregateInfo = ({
  universe,
  snsNeurons,
}: {
  universe: Universe;
  snsNeurons: {
    [rootCanisterId: string]: { neurons: SnsGovernanceDid.Neuron[] };
  };
}): {
  neuronCount: number | undefined;
  stake: bigint | undefined;
  availableMaturity: bigint | undefined;
  stakedMaturity: bigint | undefined;
} => {
  const neurons =
    snsNeurons[universe.canisterId]?.neurons.filter(snsHasValidStake);
  const stake = neurons?.reduce(
    (acc, neuron) => acc + getSnsNeuronStake(neuron),
    0n
  );
  const availableMaturity = neurons?.reduce(
    (acc, neuron) => acc + getSnsNeuronAvailableMaturity(neuron),
    0n
  );
  const stakedMaturity = neurons?.reduce(
    (acc, neuron) => acc + getSnsNeuronStakedMaturity(neuron),
    0n
  );
  return {
    neuronCount: neurons?.length,
    stake,
    availableMaturity,
    stakedMaturity,
  };
};

const getNeuronAggregateInfo = ({
  isSignedIn,
  universe,
  token,
  nnsNeurons,
  snsNeurons,
  failedActionableSnses,
}: {
  isSignedIn: boolean;
  universe: Universe;
  token: Token;
  nnsNeurons: NeuronInfo[] | undefined;
  snsNeurons: {
    [rootCanisterId: string]: { neurons: SnsGovernanceDid.Neuron[] };
  };
  failedActionableSnses: FailedActionableSnsesStoreData;
}): {
  neuronCount: number | undefined;
  stake: TokenAmountV2 | UnavailableTokenAmount | FailedTokenAmount;
  availableMaturity: bigint | undefined;
  stakedMaturity: bigint | undefined;
  isStakeLoading: boolean;
} => {
  if (!isSignedIn) {
    const stake = new UnavailableTokenAmount(token);
    return {
      neuronCount: undefined,
      stake,
      availableMaturity: undefined,
      stakedMaturity: undefined,
      isStakeLoading: false,
    };
  }

  if (failedActionableSnses.includes(universe.canisterId)) {
    return {
      neuronCount: undefined,
      stake: new FailedTokenAmount(token),
      availableMaturity: undefined,
      stakedMaturity: undefined,
      isStakeLoading: false,
    };
  }

  const { neuronCount, stake, availableMaturity, stakedMaturity } =
    universe.canisterId === OWN_CANISTER_ID_TEXT
      ? getNnsNeuronAggregateInfo(nnsNeurons)
      : getSnsNeuronAggregateInfo({ snsNeurons, universe });
  return {
    neuronCount,
    stake: isNullish(stake)
      ? new UnavailableTokenAmount(token)
      : TokenAmountV2.fromUlps({
          amount: stake,
          token,
        }),
    availableMaturity,
    stakedMaturity,
    isStakeLoading: isNullish(stake),
  };
};

export const getTableProjects = ({
  universes,
  isSignedIn,
  nnsNeurons,
  snsNeurons,
  tickersStore,
  failedActionableSnses,
  stakingRewardsResult,
}: {
  universes: Universe[];
  isSignedIn: boolean;
  nnsNeurons: NeuronInfo[] | undefined;
  snsNeurons: {
    [rootCanisterId: string]: { neurons: SnsGovernanceDid.Neuron[] };
  };
  tickersStore: TickersStoreData;
  failedActionableSnses: FailedActionableSnsesStoreData;
  stakingRewardsResult: StakingRewardResult | undefined;
}): TableProject[] => {
  return (
    universes
      // Filters out ck projects: projects without a summary or non-icp
      .filter(
        ({ canisterId, summary }) =>
          canisterId === OWN_CANISTER_ID_TEXT || nonNullish(summary)
      )
      .map((universe) => {
        const token =
          universe.canisterId === OWN_CANISTER_ID_TEXT
            ? ICPToken
            : // If the universe is an SNS universe then the summary is non-nullish.
              asNonNullish(universe.summary).token;
        const {
          neuronCount,
          stake,
          availableMaturity,
          stakedMaturity,
          isStakeLoading,
        } = getNeuronAggregateInfo({
          isSignedIn,
          universe,
          token,
          nnsNeurons,
          snsNeurons,
          failedActionableSnses,
        });
        const rowHref =
          stake instanceof FailedTokenAmount
            ? undefined
            : buildNeuronsUrl({ universe: universe.canisterId });
        const universeId = universe.canisterId;
        const ledgerCanisterId = getLedgerCanisterIdFromUniverse(universe);
        const stakeInUsd =
          stake instanceof TokenAmountV2
            ? getUsdValueFromTickers({
                amount: stake,
                ledgerCanisterId: ledgerCanisterId.toText(),
                tickers: tickersStore,
              })
            : undefined;
        const apy = isStakingRewardDataReady(stakingRewardsResult)
          ? stakingRewardsResult?.apy.get(universeId)
          : undefined;

        return {
          rowHref,
          domKey: universeId,
          universeId,
          title: universe.title,
          logo: universe.logo,
          tokenSymbol: token.symbol,
          neuronCount,
          stake,
          stakeInUsd,
          apy,
          availableMaturity,
          stakedMaturity,
          isStakeLoading,
        };
      })
  );
};

export const isIcpProject = (project: TableProject) =>
  project.universeId === OWN_CANISTER_ID_TEXT;

export const compareIcpFirst = createDescendingComparator(isIcpProject);

export const compareNonFailedTokenAmountFirst = createAscendingComparator(
  (project: TableProject) => project.stake instanceof FailedTokenAmount
);

export const compareByNeuronCount = createDescendingComparator(
  (project: TableProject) => project.neuronCount
);

export const compareByProjectTitle = createAscendingComparator(
  (project: TableProject) => project.title.toLowerCase()
);

export const compareByStakeInUsd = createDescendingComparator(
  (project: TableProject) => getUsdStake(project)
);

// Keeps projects with a stake but without a USD price above projects without
// a stake.
const compareByHasStake = createDescendingComparator(
  ({ stake }: TableProject) =>
    stake instanceof TokenAmountV2 && stake.toUlps() > 0n
);

const compareByApyCurrent = createDescendingComparator(
  (project: TableProject) => project.apy?.cur ?? 0
);

export const compareByNeuron = (universeOrder: string[]) =>
  mergeComparators([
    compareIcpFirst,
    compareNonFailedTokenAmountFirst,
    compareByNeuronCount,
    compareByUniverseOrder(universeOrder),
  ]);

export const compareByProject = (universeOrder: string[]) =>
  mergeComparators([
    compareIcpFirst,
    compareNonFailedTokenAmountFirst,
    compareByProjectTitle,
    compareByUniverseOrder(universeOrder),
  ]);

export const compareByStake = (universeOrder: string[]) =>
  mergeComparators([
    compareIcpFirst,
    compareByStakeInUsd,
    compareByHasStake,
    compareNonFailedTokenAmountFirst,
    compareByUniverseOrder(universeOrder),
  ]);

export const compareByApy = (universeOrder: string[]) =>
  mergeComparators([
    compareIcpFirst,
    compareByApyCurrent,
    compareNonFailedTokenAmountFirst,
    compareByUniverseOrder(universeOrder),
  ]);

const compareByUniverseOrder = (universeOrder: string[]) => {
  const universeIndexMap = new Map(
    universeOrder.map((id, index) => [id, index] as const)
  );
  return createAscendingComparator((project: TableProject) => {
    const index = universeIndexMap.get(project.universeId);
    return index === undefined ? Infinity : index;
  });
};

export const sortTableProjects = (
  projects: TableProject[],
  universeOrder: string[]
): TableProject[] => {
  return [...projects].sort(
    mergeComparators([
      compareIcpFirst,
      compareNonFailedTokenAmountFirst,
      compareByStakeInUsd,
      compareByHasStake,
      compareByUniverseOrder(universeOrder),
    ])
  );
};

const getUsdStake = (project: TableProject | TableNeuron) => {
  if (!("stakeInUsd" in project) || isNullish(project.stakeInUsd)) {
    return 0;
  }
  return project.stakeInUsd;
};

export const getTotalStakeInUsd = (
  projects: Array<TableProject | TableNeuron>
): number => projects.reduce((acc, project) => acc + getUsdStake(project), 0);
