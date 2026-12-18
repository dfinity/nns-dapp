import {
  LEDGER_CANISTER_ID,
  OWN_CANISTER_ID_TEXT,
} from "$lib/constants/canister-ids.constants";
import {
  DAYS_IN_AVG_YEAR,
  E8S_RATE,
  NNS_FINAL_REWARD_RATE,
  NNS_GENESIS_TIMESTAMP_SECONDS,
  NNS_INITIAL_REWARD_RATE,
  POOL_REDUCTION_FACTOR,
  SECONDS_IN_DAY,
  SECONDS_IN_EIGHT_YEARS,
  SECONDS_IN_FOUR_YEARS,
} from "$lib/constants/constants";
import {
  MAX_AGE_BONUS,
  MAX_DISSOLVE_DELAY_BONUS,
  NNS_MAXIMUM_DISSOLVE_DELAY,
} from "$lib/constants/neurons.constants";
import type { GovernanceMetricsStoreData } from "$lib/stores/governance-metrics.store";
import type { NetworkEconomicsStoreData } from "$lib/stores/network-economics.store";
import { type NeuronsStore } from "$lib/stores/neurons.store";
import { type SnsAggregatorData } from "$lib/stores/sns-aggregator.store";
import { type NeuronsStore as SNSNeuronsStore } from "$lib/stores/sns-neurons.store";
import type { CachedSnsDto } from "$lib/types/sns-aggregator";
import type { TickersStoreData } from "$lib/types/tickers";
import type { UserToken, UserTokenData } from "$lib/types/tokens-page";
import {
  cloneNeurons,
  getNeuronBonusRatio,
  getNeuronFreeMaturityE8s,
  getNeuronId,
  getNeuronTotalMaturityE8s,
  getNeuronTotalStakeAfterFeesE8s,
  getNeuronTotalValueAfterFeesE8s,
  increaseNeuronMaturity,
  isNeuronEligibleToVote,
  maximiseNeuronParams,
  type AgnosticNeuron,
  type AgnosticNeuronArray,
} from "$lib/utils/agnostic-neuron.utils";
import { bigIntDiv, bigIntMul } from "$lib/utils/bigInt.utils";
import { logWithTimestamp } from "$lib/utils/dev.utils";
import { getEightYearGangBonusE8s } from "$lib/utils/neuron.utils";
import { isNullish, nonNullish } from "@dfinity/utils";
import type { NeuronInfo } from "@icp-sdk/canisters/nns";
import { Principal } from "@icp-sdk/core/principal";

/////////////////
/// DOC REFERENCE
/// https://docs.google.com/document/d/1jjglDtCZpdTHwPLB1hwW_oR-p4jU_t6ad1Gmw5bbiBk
/////////////////

export enum APY_CALC_ERROR {
  MISSING_DATA,
  UNEXPECTED,
}

type APY = Map<
  string,
  {
    cur: number;
    max: number;
    neurons: Map<
      string,
      {
        cur: number;
        max: number;
      }
    >;
    error?: APY_CALC_ERROR;
  }
>;

export type StakingRewardData = {
  loading: false;
  rewardBalanceUSD: number;
  rewardEstimateWeekUSD: number;
  stakingPower: number;
  stakingPowerUSD: number;
  icpOnly: {
    maturityBalance: number;
    maturityEstimateWeek: number;
    stakingPower: number;
  };
  apy: APY;
};

export type StakingRewardResult =
  | { loading: true }
  | StakingRewardData
  | {
      loading: false;
      error: string;
    };

export interface StakingRewardCalcParams {
  auth: boolean;
  tokens?: UserToken[];
  snsProjects: SnsAggregatorData;
  snsNeurons: SNSNeuronsStore;
  nnsNeurons: NeuronsStore;
  nnsEconomics: NetworkEconomicsStoreData;
  fxRates: TickersStoreData;
  governanceMetrics: GovernanceMetricsStoreData;
  nnsTotalVotingPower: bigint | undefined;
}

export const isStakingRewardDataReady = (
  data?: StakingRewardResult
): data is StakingRewardData => !!data && !data.loading && !("error" in data);

export const isStakingRewardDataError = (data?: StakingRewardResult) =>
  !!data && !data.loading && "error" in data;

export const isStakingRewardDataLoading = (data?: StakingRewardResult) =>
  !!data && data.loading;

export const getStakingRewardData = (
  params: StakingRewardCalcParams,
  forceInitialDate?: Date // For testing purposes
): StakingRewardResult => {
  if (params.fxRates === "error") {
    logWithTimestamp("FX provider is failing");
    return { loading: false, error: "FX provider is failing" };
  }

  if (!params.auth) {
    logWithTimestamp("Staking rewards: user is not logged in.");
    return { loading: false, error: "Not authorized." };
  }

  if (isDataReady(params)) {
    logWithTimestamp("Staking rewards: data is available.");
    logWithTimestamp("Staking rewards: start calculation...");

    try {
      const res: StakingRewardResult = {
        loading: false,
        rewardBalanceUSD: getRewardBalanceUSD(params),
        rewardEstimateWeekUSD: getRewardEstimationForWeek(
          params,
          forceInitialDate
        ),
        stakingPower: getStakingPower(params).value,
        stakingPowerUSD: getStakingPower(params).valueUSD,
        icpOnly: getIcpOnlyStakingRewardsData(params, forceInitialDate),
        apy: getAPYs(params, forceInitialDate),
      };
      logWithTimestamp("Staking rewards: calculation completed, fields ready.");
      return res;
    } catch (e) {
      logWithTimestamp("Staking rewards: error during calculation.", e);
      return { loading: false, error: "Error during calculation." };
    }
  } else {
    logWithTimestamp("Staking rewards: waiting for data...");
    return { loading: true };
  }
};

const getRewardBalanceUSD = (params: StakingRewardCalcParams): number => {
  const { snsProjects, snsNeurons, nnsNeurons, fxRates } = params;

  const getReward = (
    neuron: AgnosticNeuron,
    ledgerPrincipal: Principal | string
  ): number =>
    bigIntDiv(getNeuronTotalMaturityE8s(neuron), BigInt(E8S_RATE), 20) *
    getFXRate(fxRates, ledgerPrincipal);

  let nnsTotalRewardUSD = 0;
  nnsNeurons.neurons?.forEach((neuron) => {
    try {
      nnsTotalRewardUSD += getReward(neuron, LEDGER_CANISTER_ID);
    } catch (e) {
      let message = `Staking rewards: unexpected error calculating NNS reward balance, ignoring neuron ${neuron.neuronId}.`;
      if (e instanceof ApyMissingDataError) {
        message = `Staking rewards: error calculating NNS reward balance, data is missing, ignoring neuron ${neuron.neuronId}.`;
      }
      logWithTimestamp(message, e);
    }
  });

  let snsTotalRewardUSD = 0;
  snsProjects.data?.forEach((sns) => {
    const rootPrincipal = sns.canister_ids.root_canister_id;
    const ledgerPrincipal = sns.canister_ids.ledger_canister_id;
    if (snsNeurons[rootPrincipal]) {
      snsNeurons[rootPrincipal].neurons.forEach((neuron) => {
        try {
          snsTotalRewardUSD += getReward(neuron, ledgerPrincipal);
        } catch (e) {
          let message = `Staking rewards: unexpected error calculating SNS reward balance, ignoring neuron ${neuron.id}.`;
          if (e instanceof ApyMissingDataError) {
            message = `Staking rewards: error calculating SNS reward balance, data is missing, ignoring neuron ${neuron.id}.`;
          }
          logWithTimestamp(message, e);
        }
      });
    }
  });

  return nnsTotalRewardUSD + snsTotalRewardUSD;
};

const getIcpOnlyStakingRewardsData = (
  params: StakingRewardCalcParams,
  forceInitialDate?: Date
) => {
  const { nnsNeurons, fxRates } = params;

  const icpOnly = {
    maturityBalance: 0,
    maturityEstimateWeek: 0,
    stakingPower: 0,
  };

  try {
    icpOnly.maturityBalance = bigIntDiv(
      nnsNeurons.neurons?.reduce((acc, neuron) => {
        return acc + getNeuronTotalMaturityE8s(neuron);
      }, 0n) || 0n,
      BigInt(E8S_RATE),
      20
    );

    icpOnly.stakingPower = getStakingPower(params).valueIcpOnly;

    const fxRate = getFXRate(fxRates, LEDGER_CANISTER_ID.toText());
    icpOnly.maturityEstimateWeek = fxRate
      ? getNnsRewardEstimationUSD(params, 7, false, forceInitialDate).total /
        fxRate
      : 0;
  } catch (e) {
    let message = `Staking rewards: unexpected error calculating ICP only staking rewards data.`;
    if (e instanceof ApyMissingDataError) {
      message = `Staking rewards: error calculating ICP only staking rewards data, missing information.`;
    }
    logWithTimestamp(message, e);
  }

  return icpOnly;
};

const getStakingPower = (params: StakingRewardCalcParams) => {
  const { snsProjects, snsNeurons, nnsNeurons, fxRates, tokens } = params;

  const getStaking = (
    neuron: AgnosticNeuron,
    ledgerPrincipal: Principal | string
  ) => {
    const staked = getNeuronTotalStakeAfterFeesE8s(neuron);
    const unstaked = getNeuronFreeMaturityE8s(neuron);

    return {
      stakedUSD:
        bigIntDiv(staked, BigInt(E8S_RATE), 20) *
        getFXRate(fxRates, ledgerPrincipal),
      totalUSD:
        bigIntDiv(staked + unstaked, BigInt(E8S_RATE), 20) *
        getFXRate(fxRates, ledgerPrincipal),
    };
  };

  let nnsTotalUSD = 0;
  let nnsStakedUSD = 0;
  nnsTotalUSD += getToken(tokens!, LEDGER_CANISTER_ID)?.balanceInUsd ?? 0;
  nnsNeurons.neurons?.forEach((neuron) => {
    try {
      nnsStakedUSD += getStaking(neuron, LEDGER_CANISTER_ID).stakedUSD;
      nnsTotalUSD += getStaking(neuron, LEDGER_CANISTER_ID).totalUSD;
    } catch (e) {
      let message = `Staking rewards: unexpected error calculating NNS staking power, ignoring neuron ${neuron.neuronId}.`;
      if (e instanceof ApyMissingDataError) {
        message = `Staking rewards: error calculating NNS staking power, data is missing, ignoring neuron ${neuron.neuronId}.`;
      }
      logWithTimestamp(message, e);
    }
  });

  let snsTotalUSD = 0;
  let snsStakedUSD = 0;
  snsProjects.data?.forEach((sns) => {
    const rootPrincipal = sns.canister_ids.root_canister_id;
    const ledgerPrincipal = sns.canister_ids.ledger_canister_id;
    snsTotalUSD += getToken(tokens!, ledgerPrincipal)?.balanceInUsd ?? 0;
    if (snsNeurons[rootPrincipal]) {
      snsNeurons[rootPrincipal].neurons.forEach((neuron) => {
        try {
          snsStakedUSD += getStaking(neuron, ledgerPrincipal).stakedUSD;
          snsTotalUSD += getStaking(neuron, ledgerPrincipal).totalUSD;
        } catch (e) {
          let message = `Staking rewards: unexpected error calculating SNS staking power, ignoring neuron ${neuron.id}.`;
          if (e instanceof ApyMissingDataError) {
            message = `Staking rewards: error calculating SNS staking power, data is missing, ignoring neuron ${neuron.id}.`;
          }
          logWithTimestamp(message, e);
        }
      });
    }
  });

  const totalStakedUSD = nnsStakedUSD + snsStakedUSD;
  const totalValueUSD = nnsTotalUSD + snsTotalUSD;

  return {
    value: totalValueUSD ? totalStakedUSD / totalValueUSD : 0,
    valueUSD: totalStakedUSD,
    valueIcpOnly: nnsTotalUSD ? nnsStakedUSD / nnsTotalUSD : 0,
  };
};

const getRewardEstimationForWeek = (
  params: StakingRewardCalcParams,
  forceInitialDate?: Date
) => {
  let nnsReward = 0;
  try {
    nnsReward = getNnsRewardEstimationUSD(
      params,
      7,
      false,
      forceInitialDate
    ).total;
  } catch (e) {
    let message =
      "Staking rewards: unexpected error calculating NNS reward estimation, ignoring NNS reward.";
    if (e instanceof ApyMissingDataError) {
      message =
        "Staking rewards: error calculating NNS reward estimation, data is missing, ignoring NNS reward.";
    }
    logWithTimestamp(message, e);
  }

  let snsReward = 0;
  snsReward =
    params.snsProjects.data?.reduce((total, sns) => {
      try {
        return (
          total +
          getSnsRewardEstimationUSD(params, 7, sns, false, forceInitialDate)
            .total
        );
      } catch (e) {
        let message = `Staking rewards: unexpected error calculating SNS reward estimation for ${sns.canister_ids.root_canister_id}, ignoring SNS reward.`;
        if (e instanceof ApyMissingDataError) {
          message = `Staking rewards: error calculating SNS reward estimation for ${sns.canister_ids.root_canister_id}, data is missing, ignoring SNS reward.`;
        }
        logWithTimestamp(message, e);
        return total;
      }
    }, 0) ?? 0;

  return nnsReward + snsReward;
};

const getNnsRewardEstimationUSD = (
  params: StakingRewardCalcParams,
  days: number,
  maximiseParams: boolean = false,
  forceInitialDate?: Date,
  dayPoolRewards?: number[]
): ReturnType<typeof getNeuronsRewardEstimationUSD> => {
  return getNeuronsRewardEstimationUSD({
    neurons: params.nnsNeurons.neurons ?? [],
    maximiseParams,
    days,
    otherParams: params,
    forceInitialDate,
    dayPoolRewards,
  });
};

const getSnsRewardEstimationUSD = (
  params: StakingRewardCalcParams,
  days: number,
  sns: CachedSnsDto,
  maximiseParams: boolean = false,
  forceInitialDate?: Date,
  dayPoolRewards?: number[]
): ReturnType<typeof getNeuronsRewardEstimationUSD> => {
  return getNeuronsRewardEstimationUSD({
    neurons:
      params.snsNeurons[sns.canister_ids.root_canister_id]?.neurons ?? [],
    maximiseParams,
    days,
    otherParams: params,
    sns,
    forceInitialDate,
    dayPoolRewards,
  });
};

const getAPYs = (params: StakingRewardCalcParams, forceInitialDate?: Date) => {
  const { snsNeurons, nnsNeurons } = params;
  const apy: APY = new Map();

  try {
    apy.set(
      OWN_CANISTER_ID_TEXT,
      getAPY(
        params,
        nnsNeurons.neurons ?? [],
        LEDGER_CANISTER_ID.toText(),
        getNnsRewardEstimationUSD,
        forceInitialDate
      )
    );
  } catch (e) {
    let message = `Staking rewards: unexpected error calculating NNS APY, using 0.`;
    let error = APY_CALC_ERROR.UNEXPECTED;
    if (e instanceof ApyMissingDataError) {
      message = `Staking rewards: error calculating NNS APY, data is missing, using 0.`;
      error = APY_CALC_ERROR.MISSING_DATA;
    }
    logWithTimestamp(message, e);
    apy.set(OWN_CANISTER_ID_TEXT, {
      cur: 0,
      max: 0,
      neurons: new Map(),
      error,
    });
  }

  params.snsProjects.data?.forEach((sns) => {
    const rootPrincipal = sns.canister_ids.root_canister_id;
    const ledgerPrincipal = sns.canister_ids.ledger_canister_id;
    try {
      apy.set(
        rootPrincipal,
        getAPY(
          params,
          snsNeurons[rootPrincipal]?.neurons ?? [],
          ledgerPrincipal,
          (params, days, maximiseParams, forceInitialDate, dayPool) =>
            getSnsRewardEstimationUSD(
              params,
              days,
              sns,
              maximiseParams,
              forceInitialDate,
              dayPool
            ),
          forceInitialDate
        )
      );
    } catch (e) {
      let message = `Staking rewards: unexpected error calculating SNS APY for ${rootPrincipal}, using 0.`;
      let error = APY_CALC_ERROR.UNEXPECTED;
      if (e instanceof ApyMissingDataError) {
        message = `Staking rewards: error calculating SNS APY for ${rootPrincipal}, data is missing, using 0.`;
        error = APY_CALC_ERROR.MISSING_DATA;
      }
      logWithTimestamp(message, e);
      apy.set(rootPrincipal, {
        cur: 0,
        max: 0,
        neurons: new Map(),
        error,
      });
    }
  });

  return apy;
};

// Length of the forward simulation. Integer days because the simulation
// iterates day-by-day; not interchangeable with DAYS_IN_AVG_YEAR (365.25),
// which is the calendar-year length used elsewhere for annual-rate conversions.
const SIMULATED_DAYS = 365;

// Per-neuron APY: (rewards during eligibility / stake) scaled by
// (fullPoolSum / eligiblePoolSum). For a neuron eligible all year the scaling
// is 1 and the value matches the original sum/stake formula. For a dissolving
// neuron eligible only for an early subset of the simulated year, the scaling
// discounts the high-pool early days so that locked >= dissolving holds at
// every dissolve-delay preset.
const annualizeWithPoolCorrection = (
  reward: number,
  stake: number,
  eligiblePoolSum: number,
  fullPoolSum: number
): number => {
  if (stake <= 0 || eligiblePoolSum <= 0) return 0;
  return (reward / stake) * (fullPoolSum / eligiblePoolSum);
};

const getAPY = (
  params: StakingRewardCalcParams,
  neurons: AgnosticNeuron[],
  ledgerPrincipal: Principal | string,
  rewardEstimationFunction: (
    params: StakingRewardCalcParams,
    days: number,
    maximiseParams?: boolean,
    forceInitialDate?: Date,
    dayPoolRewards?: number[]
  ) => ReturnType<typeof getNeuronsRewardEstimationUSD>,
  forceInitialDate?: Date
) => {
  // APY is the reward divided by the stake, so the token price cancels out.
  // A rate of 1 gives both values in tokens, which works without a USD price.
  const ledgerId =
    ledgerPrincipal instanceof Principal
      ? ledgerPrincipal.toText()
      : ledgerPrincipal;
  const tokenParams: StakingRewardCalcParams = {
    ...params,
    fxRates: { [ledgerId]: 1 },
  };
  const {
    neurons: yearEstimatedRewardNeurons,
    eligiblePoolSums: yearEstimatedEligiblePoolSums,
    fullPoolSum: yearFullPoolSum,
    dayPoolRewards: yearDayPoolRewards,
  } = rewardEstimationFunction(
    tokenParams,
    SIMULATED_DAYS,
    false,
    forceInitialDate
  );
  // The day-by-day pool reward depends only on the date window and reward
  // params (not on neuron state or maximise flags), so reuse the array from
  // the cur pass instead of recomputing it for the max pass.
  const {
    neurons: yearEstimatedMaxRewardNeurons,
    eligiblePoolSums: yearEstimatedMaxEligiblePoolSums,
  } = rewardEstimationFunction(
    tokenParams,
    SIMULATED_DAYS,
    true,
    forceInitialDate,
    yearDayPoolRewards
  );

  let totalStake = 0;
  let totalMaxStake = 0;
  let stakeWeightedApySum = 0;
  let stakeWeightedMaxApySum = 0;
  const singleNeuronsApy = new Map<string, { cur: number; max: number }>();

  neurons.forEach((neuron) => {
    const neuronTotalStake = bigIntDiv(
      getNeuronTotalStakeAfterFeesE8s(neuron),
      BigInt(E8S_RATE),
      8
    );
    totalStake += neuronTotalStake;

    const neuronTotalMaxStake = bigIntDiv(
      // Considering the un-staked maturity as well
      getNeuronTotalValueAfterFeesE8s(neuron),
      BigInt(E8S_RATE),
      8
    );
    totalMaxStake += neuronTotalMaxStake;

    const neuronId = getNeuronId(neuron);
    const cur = annualizeWithPoolCorrection(
      yearEstimatedRewardNeurons.get(neuronId) ?? 0,
      neuronTotalStake,
      yearEstimatedEligiblePoolSums.get(neuronId) ?? 0,
      yearFullPoolSum
    );
    const max = annualizeWithPoolCorrection(
      yearEstimatedMaxRewardNeurons.get(neuronId) ?? 0,
      neuronTotalMaxStake,
      yearEstimatedMaxEligiblePoolSums.get(neuronId) ?? 0,
      yearFullPoolSum
    );
    singleNeuronsApy.set(neuronId, { cur, max });
    stakeWeightedApySum += cur * neuronTotalStake;
    stakeWeightedMaxApySum += max * neuronTotalMaxStake;
  });

  return {
    cur: totalStake ? stakeWeightedApySum / totalStake : 0,
    max: totalMaxStake ? stakeWeightedMaxApySum / totalMaxStake : 0,
    neurons: singleNeuronsApy,
  };
};

/////////////////////
/// SUPPORT FUNCTIONS
/////////////////////

const isDataReady = (params: StakingRewardCalcParams) => {
  const {
    tokens,
    snsProjects,
    snsNeurons,
    nnsNeurons,
    nnsEconomics,
    fxRates,
    governanceMetrics,
    nnsTotalVotingPower,
  } = params;

  const areTokensReady =
    !!tokens && !tokens.some((t) => t.balance === "loading");
  const areSnsProjectsReady = Boolean(snsProjects?.data);
  // A network without SNS projects has no SNS neurons to load.
  const areSnsNeuronsReady =
    snsProjects?.data?.length === 0 || Boolean(Object.keys(snsNeurons).length);
  const areNnsNeuronsReady = Boolean(nnsNeurons?.neurons);
  const isNnsEconomicsReady = Boolean(nnsEconomics.parameters);
  const areFXRatesReady = fxRates !== "error" && Boolean(fxRates);
  const isGovernanceMetricsReady = Boolean(governanceMetrics.metrics);
  const isNnsTotalVotingPowerReady = nonNullish(nnsTotalVotingPower);

  return [
    areTokensReady,
    areSnsProjectsReady,
    areSnsNeuronsReady,
    areNnsNeuronsReady,
    isNnsEconomicsReady,
    areFXRatesReady,
    isGovernanceMetricsReady,
    isNnsTotalVotingPowerReady,
  ].every((x) => x === true);
};

// Pool reward per simulated day, computed once and shared across all neurons.
// Depends only on reward params and the date window (not on neuron state), so
// it can be reused for the cur/max simulation passes and avoids recomputing
// inside getTokenReward for every neuron-day.
const computeDayPoolRewards = (
  rewardParams: ReturnType<typeof getRewardParams>,
  days: number,
  sns?: CachedSnsDto,
  forceInitialDate?: Date
): number[] => {
  const genesis = getGenesisTimestampSeconds(sns);
  const result: number[] = new Array(days);
  let hasZero = false;
  for (let i = 0; i < days; i++) {
    const poolReward = getPoolReward({
      genesisTimestampSeconds: genesis,
      referenceDate: getDate(i, forceInitialDate),
      transitionDurationSeconds: rewardParams.rewardTransition,
      initialRewardRate: rewardParams.initialReward,
      finalRewardRate: rewardParams.finalReward,
      totalSupply: rewardParams.totalSupply,
      poolReductionFactor: rewardParams.poolReductionFactor,
    });
    if (poolReward === 0) hasZero = true;
    result[i] = poolReward;
  }
  if (hasZero) {
    logWithTimestamp(
      `Staking rewards: pool reward is 0 for ${sns ? sns.canister_ids.root_canister_id : OWN_CANISTER_ID_TEXT} on one or more simulated days.`
    );
  }
  return result;
};

const getNeuronsRewardEstimationUSD = (params: {
  neurons: AgnosticNeuronArray;
  maximiseParams?: boolean;
  days: number;
  sns?: CachedSnsDto;
  forceInitialDate?: Date;
  otherParams: StakingRewardCalcParams;
  // Optional precomputed pool rewards. Callers running the simulation twice
  // (e.g. getAPY's cur+max passes) can compute it once and thread it through
  // to avoid the redundant per-day pool calculation.
  dayPoolRewards?: number[];
}): {
  total: number;
  neurons: Map<string, number>;
  // Sum of the pool reward over the days each neuron was eligible to vote.
  // Used together with the full-window pool sum to annualize APY with a
  // pool-decay correction (see getAPY), so that a dissolving neuron whose
  // short eligibility window lands on the highest-pool days of the year
  // doesn't appear to out-earn the equivalent locked neuron.
  eligiblePoolSums: Map<string, number>;
  fullPoolSum: number;
  dayPoolRewards: number[];
} => {
  const {
    neurons: _neurons,
    maximiseParams,
    days,
    sns,
    forceInitialDate,
    otherParams,
    dayPoolRewards: precomputedDayPoolRewards,
  } = params;

  const rewardParams = getRewardParams(otherParams, sns);
  const dayPoolRewards =
    precomputedDayPoolRewards ??
    computeDayPoolRewards(rewardParams, days, sns, forceInitialDate);
  const fullPoolSum = dayPoolRewards.reduce((acc, p) => acc + p, 0);

  if (!_neurons || _neurons.length === 0) {
    return {
      total: 0,
      neurons: new Map(),
      eligiblePoolSums: new Map(),
      fullPoolSum,
      dayPoolRewards,
    };
  }
  const neurons = cloneNeurons(_neurons);

  if (maximiseParams) {
    neurons.forEach((neuron) =>
      maximiseNeuronParams(neuron, rewardParams.maxDissolve, forceInitialDate)
    );
  }

  let neuronsTotalRewardUSD = 0;
  const singleNeuronRewardsUSD = new Map<string, number>();
  const eligiblePoolSums = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    const dayPoolReward = dayPoolRewards[i];
    const referenceDate = getDate(i, forceInitialDate);
    const projectDayRewardUSD = neurons.reduce((acc, neuron) => {
      let neuronVotingPower = 0n;
      const neuronId = getNeuronId(neuron);

      if (
        isNeuronEligibleToVote(
          neuron,
          rewardParams.minStake,
          rewardParams.minDissolve,
          referenceDate
        )
      ) {
        eligiblePoolSums.set(
          neuronId,
          (eligiblePoolSums.get(neuronId) ?? 0) + dayPoolReward
        );

        const baseStake = getNeuronTotalStakeAfterFeesE8s(neuron);
        const eightYearGangExtra = !sns
          ? getEightYearGangBonusE8s(neuron as NeuronInfo, referenceDate)
          : 0n;
        const fullStake = baseStake + eightYearGangExtra;
        if (fullStake > 0n) {
          const votingPowerRatio =
            1 + getNeuronBonus(otherParams, neuron, i, sns, forceInitialDate);
          neuronVotingPower = bigIntMul(fullStake, votingPowerRatio, 20);
        }
      }

      if (neuronVotingPower > 0n) {
        const tokenReward = getTokenReward(
          otherParams,
          neuronVotingPower,
          dayPoolReward,
          sns
        );

        const rewardUSD =
          tokenReward *
          getFXRate(
            otherParams.fxRates,
            sns ? sns.canister_ids.ledger_canister_id : LEDGER_CANISTER_ID
          );

        const prev = singleNeuronRewardsUSD.get(neuronId) ?? 0;
        singleNeuronRewardsUSD.set(neuronId, prev + rewardUSD);

        increaseNeuronMaturity(
          neuron,
          BigInt(Math.floor(tokenReward * Number(E8S_RATE)))
        );
        return acc + rewardUSD;
      } else {
        return acc;
      }
    }, 0);

    neuronsTotalRewardUSD += projectDayRewardUSD;
  }

  return {
    total: neuronsTotalRewardUSD,
    neurons: singleNeuronRewardsUSD,
    eligiblePoolSums,
    fullPoolSum,
    dayPoolRewards,
  };
};

const getFXRate = (
  fxRates: TickersStoreData,
  ledgerPrincipal: Principal | string
) => {
  const principal =
    ledgerPrincipal instanceof Principal
      ? ledgerPrincipal.toText()
      : ledgerPrincipal;
  const rate = (fxRates as Record<string, number>)[principal];

  if (isNullish(rate)) {
    throw new ApyMissingDataError(`FX rate for ${principal}.`);
  }
  return rate;
};

const getToken = (tokens: UserToken[], ledgerPrincipal: Principal | string) => {
  return tokens.find(
    (t) =>
      t.ledgerCanisterId.toText() ===
      (ledgerPrincipal instanceof Principal
        ? ledgerPrincipal.toText()
        : ledgerPrincipal)
  ) as UserTokenData | undefined;
};

const getDate = (addDays: number = 0, forceInitialDate?: Date): Date => {
  const now = forceInitialDate ?? new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  date.setDate(now.getDate() + addDays);
  return date;
};

const getPoolReward = (params: {
  genesisTimestampSeconds: number;
  totalSupply: number;
  initialRewardRate: number;
  finalRewardRate: number;
  transitionDurationSeconds: number;
  referenceDate: Date;
  poolReductionFactor?: number;
}) => {
  const {
    genesisTimestampSeconds,
    totalSupply,
    initialRewardRate,
    finalRewardRate,
    transitionDurationSeconds,
    referenceDate,
    poolReductionFactor = 1,
  } = params;

  let rewardRate = 0;

  const durationDays = transitionDurationSeconds / SECONDS_IN_DAY;
  const elapsedDays = Math.round(
    (referenceDate.getTime() / 1000 - genesisTimestampSeconds) / SECONDS_IN_DAY
  );

  if (elapsedDays > durationDays) {
    rewardRate = finalRewardRate;
  } else {
    const rateDiff = initialRewardRate - finalRewardRate;
    const remainingDays = durationDays - elapsedDays;
    rewardRate =
      finalRewardRate + rateDiff * (remainingDays / durationDays) ** 2;
  }

  return (totalSupply * rewardRate * poolReductionFactor) / DAYS_IN_AVG_YEAR;
};

const getTokenReward = (
  params: StakingRewardCalcParams,
  neuronVotingPower: bigint,
  poolReward: number,
  sns?: CachedSnsDto
) => {
  const totalVotingPower = sns
    ? BigInt(
        sns.metrics?.get_metrics_result.Ok?.voting_power_metrics
          ?.governance_total_potential_voting_power ?? 0
      )
    : params.nnsTotalVotingPower;

  if (!totalVotingPower) {
    throw new ApyMissingDataError(
      "total voting power for " +
        (sns ? sns.canister_ids.root_canister_id : OWN_CANISTER_ID_TEXT)
    );
  }

  const neuronRewardRatioForTheDay = bigIntDiv(
    neuronVotingPower,
    totalVotingPower!,
    20
  );

  return (
    Math.trunc(poolReward * E8S_RATE * neuronRewardRatioForTheDay) / E8S_RATE
  );
};

const getNeuronBonus = (
  params: StakingRewardCalcParams,
  neuron: AgnosticNeuron,
  addDays: number,
  sns?: CachedSnsDto,
  forceInitialDate?: Date
): number => {
  const rp = getRewardParams(params, sns);
  return getNeuronBonusRatio(neuron, {
    dissolveMax: rp.maxDissolve,
    dissolveBonus: rp.maxDissolveBonus,
    ageMax: rp.maxAge,
    ageBonus: rp.maxAgeBonus,
    referenceDate: getDate(addDays, forceInitialDate),
    dissolveConvexity: rp.dissolveConvexity,
  });
};

const getGenesisTimestampSeconds = (sns?: CachedSnsDto): number => {
  if (sns) {
    const snsGenesisTimestamp =
      sns.metrics?.get_metrics_result.Ok?.genesis_timestamp_seconds;
    if (snsGenesisTimestamp) {
      return snsGenesisTimestamp;
    } else {
      logWithTimestamp(
        `Staking rewards: No genesis timestamp found for SNS ${sns.canister_ids.root_canister_id}, using 0.`
      );
      return 0;
    }
  } else {
    return NNS_GENESIS_TIMESTAMP_SECONDS;
  }
};

const getRewardParams = (
  params: StakingRewardCalcParams,
  sns?: CachedSnsDto
) => {
  if (sns) {
    return getSnsRewardParams(sns);
  } else {
    return getNnsRewardParams(params);
  }
};

class ApyMissingDataError extends Error {
  constructor(message: string, ...args: ErrorOptions[]) {
    logWithTimestamp("Staking rewards: missing data for" + message + ".");
    super(message, ...args);
  }
}

/////////////////////////
/// SUPPORT FUNCTIONS SNS
/////////////////////////

const getSnsRewardParams = (sns: CachedSnsDto) => {
  const snsSystemParams = sns.nervous_system_parameters;

  return {
    minDissolve: BigInt(
      snsSystemParams.neuron_minimum_dissolve_delay_to_vote_seconds ?? 0
    ),
    minStake: BigInt(snsSystemParams.neuron_minimum_stake_e8s ?? 0),
    maxDissolve: snsSystemParams.max_dissolve_delay_seconds ?? 0,
    maxDissolveBonus:
      (snsSystemParams.max_dissolve_delay_bonus_percentage ?? 0) / 100,
    maxAge: snsSystemParams.max_neuron_age_for_age_bonus ?? 0,
    maxAgeBonus: (snsSystemParams.max_age_bonus_percentage ?? 0) / 100,
    initialReward:
      (snsSystemParams.voting_rewards_parameters
        ?.initial_reward_rate_basis_points ?? 0) / 10000,
    finalReward:
      (snsSystemParams.voting_rewards_parameters
        ?.final_reward_rate_basis_points ?? 0) / 10000,
    rewardTransition:
      snsSystemParams.voting_rewards_parameters
        ?.reward_rate_transition_duration_seconds ?? 0,
    totalSupply: Math.trunc(sns.icrc1_total_supply / E8S_RATE),
    dissolveConvexity: 1,
    poolReductionFactor: undefined,
  };
};

/////////////////////////
/// SUPPORT FUNCTIONS NNS
/////////////////////////

const getNnsRewardParams = (params: StakingRewardCalcParams) => ({
  minDissolve:
    params.nnsEconomics.parameters?.votingPowerEconomics
      ?.neuronMinimumDissolveDelayToVoteSeconds ?? 0n,
  minStake: params.nnsEconomics.parameters?.neuronMinimumStake ?? 0n,
  maxDissolve: NNS_MAXIMUM_DISSOLVE_DELAY,
  maxDissolveBonus: MAX_DISSOLVE_DELAY_BONUS,
  maxAge: SECONDS_IN_FOUR_YEARS,
  maxAgeBonus: MAX_AGE_BONUS,
  initialReward: NNS_INITIAL_REWARD_RATE,
  finalReward: NNS_FINAL_REWARD_RATE,
  rewardTransition: SECONDS_IN_EIGHT_YEARS,
  totalSupply: Number(params.governanceMetrics.metrics?.totalSupplyIcp),
  dissolveConvexity: 2,
  poolReductionFactor: POOL_REDUCTION_FACTOR,
});
