import { makeSnsDummyProposals } from "$lib/api/dev.api";
import {
  addNeuronPermissions,
  autoStakeMaturity as autoStakeMaturityApi,
  claimNeuron,
  disburse as disburseApi,
  disburseMaturity as disburseMaturityApi,
  getNeuronBalance,
  getSnsNeuron as getSnsNeuronApi,
  increaseDissolveDelay,
  nextNeuronAccount,
  querySnsNeuron,
  querySnsNeurons,
  refreshNeuron,
  removeNeuronPermissions,
  setFollowees,
  setFollowing as setFollowingApi,
  splitNeuron as splitNeuronApi,
  stakeMaturity as stakeMaturityApi,
  startDissolving as startDissolvingApi,
  stopDissolving as stopDissolvingApi,
} from "$lib/api/sns-governance.api";
import { FORCE_CALL_STRATEGY } from "$lib/constants/mockable.constants";
import { HOTKEY_PERMISSIONS } from "$lib/constants/sns-neurons.constants";
import { snsParametersStore } from "$lib/derived/sns-parameters.derived";
import { snsTokenSymbolSelectedStore } from "$lib/derived/sns/sns-token-symbol-selected.store";
import { snsTokensByRootCanisterIdStore } from "$lib/derived/sns/sns-tokens.derived";
import { loadActionableProposalsForSns } from "$lib/services/actionable-sns-proposals.services";
import { getAuthenticatedIdentity } from "$lib/services/auth.services";
import {
  hasPendingTokenTransfer,
  transferTokens,
  type IcrcTransferTokensUserParams,
} from "$lib/services/icrc-accounts.services";
import {
  queryAndUpdate,
  type QueryAndUpdateStrategy,
} from "$lib/services/utils.services";
import {
  snsNeuronsStore,
  type ProjectNeuronStore,
} from "$lib/stores/sns-neurons.store";
import { snsSummariesStore } from "$lib/stores/sns.store";
import {
  toastsError,
  toastsShow,
  toastsSuccess,
} from "$lib/stores/toasts.store";
import type { Account } from "$lib/types/account";
import type { SnsTopicFollowing } from "$lib/types/sns";
import { isLastCall } from "$lib/utils/env.utils";
import { toToastError } from "$lib/utils/error.utils";
import {
  followeesByFunction,
  getSnsDissolvingTimeInSeconds,
  getSnsLockedTimeInSeconds,
  getSnsNeuronByHexId,
  hasAutoStakeMaturityOn,
  isEnoughAmountToSplit,
  nextMemo,
  subaccountToHexString,
} from "$lib/utils/sns-neuron.utils";
import { snsTopicKeyToTopic } from "$lib/utils/sns-topics.utils";
import { formatTokenE8s, numberToE8s } from "$lib/utils/token.utils";
import { hexStringToBytes } from "$lib/utils/utils";
import {
  arrayOfNumberToUint8Array,
  assertNonNullish,
  bigIntToUint8Array,
  fromDefinedNullable,
  fromNullable,
  isNullish,
  nonNullish,
} from "@dfinity/utils";
import {
  decodeIcrcAccount,
  encodeIcrcAccount,
} from "@icp-sdk/canisters/ledger/icrc";
import type { E8s } from "@icp-sdk/canisters/nns";
import {
  neuronSubaccount,
  type SnsGovernanceDid,
} from "@icp-sdk/canisters/sns";
import type { Identity } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { get } from "svelte/store";

// For each project, goes up with each neurons load. A response is out of date
// when a later load of the same project wrote certified neurons to the store,
// or reset the store after a failed load. So an older response cannot replace
// newer certified neurons.
const snsNeuronsLoads = new Map<
  string,
  { count: number; latestCertified: number }
>();

const getSnsNeuronsLoads = (key: string) => {
  const loads = snsNeuronsLoads.get(key) ?? {
    count: 0,
    latestCertified: 0,
  };
  snsNeuronsLoads.set(key, loads);
  return loads;
};

// Returns a check that is true when a load of the project that starts after
// this point wrote certified neurons or reset the store. Then the store has
// newer neurons than a single neuron that is loaded from this point.
export const startSnsSingleNeuronLoad = (rootCanisterId: Principal) => {
  const loads = getSnsNeuronsLoads(rootCanisterId.toText());
  const loadsAtStart = loads.count;
  return () => loads.latestCertified > loadsAtStart;
};

const startSnsNeuronsLoad = ({
  rootCanisterId,
  makesUpdateCall,
}: {
  rootCanisterId: Principal;
  makesUpdateCall: boolean;
}) => {
  const key = rootCanisterId.toText();
  const loads = getSnsNeuronsLoads(key);
  loads.count += 1;
  const load = loads.count;

  return {
    isOutdated: () => loads.latestCertified > load,
    // Call after the load wrote certified neurons or reset the store.
    markCertifiedWrite: () => {
      if (makesUpdateCall) {
        loads.latestCertified = load;
      }
    },
    // Data of a query-only load does not replace certified neurons.
    isQueryOverCertified: () =>
      !makesUpdateCall && get(snsNeuronsStore)[key]?.certified === true,
  };
};

/**
 * Loads sns neurons in store.
 * (Loads sns parameters when not already in the store)
 *
 * @param {Principal} rootCanisterId
 * @param {Object} options
 * @param {QueryAndUpdateStrategy} options.strategy Defaults to `FORCE_CALL_STRATEGY`.
 * @returns {void}
 */
export const syncSnsNeurons = async (
  rootCanisterId: Principal,
  { strategy }: { strategy?: QueryAndUpdateStrategy } = {}
): Promise<void> => {
  const callStrategy = strategy ?? FORCE_CALL_STRATEGY;
  const { isOutdated, isQueryOverCertified, markCertifiedWrite } =
    startSnsNeuronsLoad({
      rootCanisterId,
      makesUpdateCall: callStrategy !== "query",
    });

  return queryAndUpdate<SnsGovernanceDid.Neuron[], unknown>({
    strategy: callStrategy,
    request: ({ certified, identity }) =>
      querySnsNeurons({
        rootCanisterId,
        identity,
        certified,
      }),
    onLoad: async ({ response: neurons, certified }) => {
      if (isOutdated() || isQueryOverCertified()) {
        return;
      }
      snsNeuronsStore.setNeurons({
        rootCanisterId,
        neurons,
        certified,
      });
      if (certified) {
        markCertifiedWrite();
      }
    },
    onError: ({ error: err, certified, strategy }) => {
      console.error(err);

      if (
        !isLastCall({ strategy, certified }) ||
        isOutdated() ||
        isQueryOverCertified()
      ) {
        return;
      }

      // hide unproven data
      snsNeuronsStore.resetProject(rootCanisterId);
      markCertifiedWrite();

      toastsError(
        toToastError({
          err,
          fallbackErrorLabelKey: "error.sns_neurons_load",
        })
      );
    },
    logMessage: "Syncing Sns Neurons",
  });
};

export const loadSnsNeurons = async ({
  rootCanisterId,
  certified,
}: {
  rootCanisterId: Principal;
  certified: boolean;
}): Promise<void> => {
  const { isOutdated, isQueryOverCertified, markCertifiedWrite } =
    startSnsNeuronsLoad({
      rootCanisterId,
      makesUpdateCall: certified,
    });
  const identity = await getAuthenticatedIdentity();
  const neurons = await querySnsNeurons({
    identity,
    rootCanisterId,
    certified,
  });
  if (isOutdated() || isQueryOverCertified()) {
    return;
  }
  snsNeuronsStore.setNeurons({
    rootCanisterId,
    certified,
    neurons,
  });
  if (certified) {
    markCertifiedWrite();
  }
};

const getSnsNeuronsFromStoreByProject = (
  rootCanisterId: Principal
): ProjectNeuronStore | undefined =>
  get(snsNeuronsStore)[rootCanisterId.toText()];

const getNeuronFromStoreByIdHex = ({
  neuronIdHex,
  rootCanisterId,
}: {
  neuronIdHex: string;
  rootCanisterId: Principal;
}): { neuron?: SnsGovernanceDid.Neuron; certified: boolean } => {
  const projectData = getSnsNeuronsFromStoreByProject(rootCanisterId);
  const neuron = getSnsNeuronByHexId({
    neuronIdHex,
    neurons: projectData?.neurons,
  });
  return {
    neuron,
    certified: projectData?.certified ?? false,
  };
};

export const getSnsNeuron = async ({
  neuronIdHex,
  rootCanisterId,
  forceFetch = false,
  onLoad,
  onError,
}: {
  neuronIdHex: string;
  rootCanisterId: Principal;
  forceFetch?: boolean;
  onLoad: ({
    certified,
    neuron,
  }: {
    certified: boolean;
    neuron: SnsGovernanceDid.Neuron;
  }) => void;
  onError?: ({
    certified,
    error,
  }: {
    certified: boolean;
    error: unknown;
  }) => void;
}): Promise<void> => {
  if (!forceFetch) {
    const { neuron, certified } = getNeuronFromStoreByIdHex({
      neuronIdHex,
      rootCanisterId,
    });
    if (neuron !== undefined) {
      onLoad({
        neuron,
        certified,
      });
      return;
    }
  }
  const neuronId = arrayOfNumberToUint8Array(hexStringToBytes(neuronIdHex));
  return queryAndUpdate<SnsGovernanceDid.Neuron, Error>({
    request: ({ certified, identity }) =>
      getSnsNeuronApi({
        rootCanisterId,
        identity,
        certified,
        neuronId: { id: neuronId },
      }),
    onLoad: async ({ response: neuron, certified }) => {
      onLoad({ neuron, certified });
    },
    onError: ({ certified, error }) => {
      onError?.({ certified, error });
    },
    logMessage: `Getting Sns Neuron ${neuronIdHex}`,
  });
};

// Implement when SNS neurons can be controlled with Ledger devices
export const getSnsNeuronIdentity = (): Promise<Identity> =>
  getAuthenticatedIdentity();

export const addHotkey = async ({
  neuronId,
  hotkey,
  rootCanisterId,
}: {
  neuronId: SnsGovernanceDid.NeuronId;
  hotkey: Principal;
  rootCanisterId: Principal;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();
    await addNeuronPermissions({
      permissions: HOTKEY_PERMISSIONS,
      identity,
      principal: hotkey,
      rootCanisterId,
      neuronId,
    });
    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_add_hotkey",
      err,
    });
    return { success: false };
  }
};

export const removeHotkey = async ({
  neuronId,
  hotkey,
  rootCanisterId,
}: {
  neuronId: SnsGovernanceDid.NeuronId;
  hotkey: string;
  rootCanisterId: Principal;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();
    const principal = Principal.fromText(hotkey);
    await removeNeuronPermissions({
      permissions: HOTKEY_PERMISSIONS,
      identity,
      principal,
      rootCanisterId,
      neuronId,
    });
    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_remove_hotkey",
      err,
    });
    return { success: false };
  }
};

export const splitNeuron = async ({
  rootCanisterId,
  neuronId,
  amount,
  neuronMinimumStake,
}: {
  rootCanisterId: Principal;
  neuronId: SnsGovernanceDid.NeuronId;
  amount: number;
  neuronMinimumStake: E8s;
}): Promise<{ success: boolean }> => {
  try {
    const token = get(snsTokenSymbolSelectedStore);
    assertNonNullish(token, "token not defined");

    const transactionFee = get(snsTokensByRootCanisterIdStore)[
      rootCanisterId.toText()
    ]?.fee;
    assertNonNullish(transactionFee, "fee not defined");

    const amountE8s = numberToE8s(amount);
    const amountAndFee = amountE8s + transactionFee;

    // minimum validation
    if (
      !isEnoughAmountToSplit({
        amount: amountAndFee,
        fee: transactionFee,
        neuronMinimumStake,
      })
    ) {
      toastsError({
        labelKey: "error__sns.sns_amount_not_enough_stake_neuron",
        substitutions: {
          $minimum: formatTokenE8s({ value: neuronMinimumStake }),
          $token: token.symbol,
        },
      });
      return { success: false };
    }

    // TODO: Get identity depending on account to support HW accounts
    const identity = await getSnsNeuronIdentity();
    // reload neurons (should be actual for nextMemo calculation)
    await loadSnsNeurons({
      rootCanisterId,
      certified: true,
    });
    const neurons = get(snsNeuronsStore)[rootCanisterId.toText()]
      .neurons as SnsGovernanceDid.Neuron[];
    // User can try to split and stake at the same time for a single principal id.
    // The call would fail but client could just try again after displaying the error to the user.
    // `memo` parameter may become optional in the future.
    const memo = nextMemo({
      identity,
      neurons,
    });

    await splitNeuronApi({
      rootCanisterId,
      identity,
      neuronId,
      amount: amountAndFee,
      memo,
    });

    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_split_neuron",
      err,
    });
    return { success: false };
  }
};

export const disburse = async ({
  rootCanisterId,
  neuronId,
}: {
  rootCanisterId: Principal;
  neuronId: SnsGovernanceDid.NeuronId;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();

    await disburseApi({
      rootCanisterId,
      identity,
      neuronId,
    });

    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_disburse",
      err,
    });
    return { success: false };
  }
};

export const startDissolving = async ({
  rootCanisterId,
  neuronId,
}: {
  rootCanisterId: Principal;
  neuronId: SnsGovernanceDid.NeuronId;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();

    await startDissolvingApi({
      rootCanisterId,
      identity,
      neuronId,
    });

    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_start_dissolving",
      err,
    });
    return { success: false };
  }
};

export const stopDissolving = async ({
  rootCanisterId,
  neuronId,
}: {
  rootCanisterId: Principal;
  neuronId: SnsGovernanceDid.NeuronId;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();

    await stopDissolvingApi({
      rootCanisterId,
      identity,
      neuronId,
    });

    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_stop_dissolving",
      err,
    });
    return { success: false };
  }
};

export const updateDelay = async ({
  rootCanisterId,
  neuron,
  dissolveDelaySeconds,
}: {
  rootCanisterId: Principal;
  neuron: SnsGovernanceDid.Neuron;
  dissolveDelaySeconds: number;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();

    const existingDissolveDelay = Number(
      getSnsLockedTimeInSeconds(neuron) ??
        getSnsDissolvingTimeInSeconds(neuron) ??
        0n
    );

    await increaseDissolveDelay({
      rootCanisterId,
      identity,
      neuronId: fromDefinedNullable(neuron.id),
      additionalDissolveDelaySeconds:
        dissolveDelaySeconds - existingDissolveDelay,
    });

    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_dissolve_delay_action",
      err,
    });

    return { success: false };
  }
};

const getSnsTransferParams = (
  rootCanisterId: Principal
): {
  ledgerCanisterId: Principal;
  governanceCanisterId: Principal;
  fee: bigint;
} => {
  const rootCanisterIdText = rootCanisterId.toText();
  const summary = get(snsSummariesStore).find(
    (summary) => summary.rootCanisterId.toText() === rootCanisterIdText
  );
  if (isNullish(summary)) {
    throw new Error("error__sns.undefined_project");
  }

  const fee = get(snsTokensByRootCanisterIdStore)[rootCanisterIdText]?.fee;
  if (isNullish(fee)) {
    throw new Error("error.transaction_fee_not_found");
  }

  const { ledgerCanisterId, governanceCanisterId } = summary;
  return { ledgerCanisterId, governanceCanisterId, fee };
};

export const increaseStakeNeuron = async ({
  rootCanisterId,
  amount,
  account,
  neuronId,
}: {
  rootCanisterId: Principal;
  amount: number;
  account: Account;
  neuronId: SnsGovernanceDid.NeuronId;
}): Promise<{
  success: boolean;
  unknownOutcome?: boolean;
  alreadySent?: boolean;
  // Set after a successful transfer: false if the stake was not refreshed.
  stakeRefreshed?: boolean;
}> => {
  try {
    // TODO: Get identity depending on account to support HW accounts
    const identity = await getAuthenticatedIdentity();
    const { ledgerCanisterId, governanceCanisterId, fee } =
      getSnsTransferParams(rootCanisterId);

    // `transferTokens` shows its own errors.
    const { blockIndex, unknownOutcome, alreadySent } = await transferTokens({
      source: account,
      destinationAddress: encodeIcrcAccount({
        owner: governanceCanisterId,
        subaccount: Uint8Array.from(neuronId.id),
      }),
      amountUlps: numberToE8s(amount),
      fee,
      ledgerCanisterId,
    });
    const success = nonNullish(blockIndex);

    // After an unknown outcome, the tokens can be on the neuron account.
    if (!success && unknownOutcome !== true) {
      return { success: false };
    }

    let stakeRefreshed = true;
    try {
      await refreshNeuron({ rootCanisterId, identity, neuronId });
    } catch (err: unknown) {
      console.error(err);
      stakeRefreshed = false;
    }

    if (!success) {
      return { success: false, unknownOutcome: true };
    }

    if (!stakeRefreshed) {
      toastsShow({
        level: "warn",
        labelKey: "error__sns.sns_increase_stake_refresh_failed",
      });
    }

    return { success: true, alreadySent, stakeRefreshed };
  } catch (err) {
    toastsError(
      toToastError({
        err,
        fallbackErrorLabelKey: "error__sns.sns_increase_stake",
      })
    );

    return { success: false };
  }
};

interface StakeTransfer {
  subaccount: Uint8Array;
  index: bigint;
  transfer: IcrcTransferTokensUserParams;
  // True if the transfer must repeat an earlier attempt.
  retryOnly: boolean;
}

/**
 * Returns the transfer to the account of the next neuron. If an earlier stake
 * of the same amount had an unknown outcome, returns that transfer instead, so
 * that the ledger can detect the duplicate.
 * Returns undefined if it is not clear that the earlier stake went through.
 */
const getStakeTransfer = async ({
  rootCanisterId,
  identity,
  account,
  stakeE8s,
}: {
  rootCanisterId: Principal;
  identity: Identity;
  account: Account;
  stakeE8s: bigint;
}): Promise<StakeTransfer | undefined> => {
  const { ledgerCanisterId, governanceCanisterId, fee } =
    getSnsTransferParams(rootCanisterId);
  const controller = identity.getPrincipal();

  const toStakeTransfer = (index: bigint): StakeTransfer => {
    const subaccount = Uint8Array.from(
      neuronSubaccount({ controller, index: Number(index) })
    );
    const transfer = {
      source: account,
      destinationAddress: encodeIcrcAccount({
        owner: governanceCanisterId,
        subaccount,
      }),
      amountUlps: stakeE8s,
      fee,
      ledgerCanisterId,
      memo: bigIntToUint8Array(index),
    };
    return {
      subaccount,
      index,
      transfer,
      retryOnly: hasPendingTokenTransfer(transfer),
    };
  };

  const { index: nextIndex } = await nextNeuronAccount({
    rootCanisterId,
    identity,
    controller,
  });

  // The app claims a funded account when the user opens the neurons page, also
  // in another tab. Then the earlier transfer went to a neuron that exists now.
  for (let index = nextIndex - 1n; index >= 0n; index--) {
    const earlier = toStakeTransfer(index);
    if (!earlier.retryOnly) {
      continue;
    }
    // With another balance, the neuron can come from another stake, and the
    // transfer could increase the stake of that neuron. But a top-up can also
    // change the balance, so a new stake could be a second payment.
    const balanceE8s = await getNeuronBalance({
      rootCanisterId,
      neuronId: { id: earlier.subaccount },
      certified: true,
      identity,
    });
    return balanceE8s === stakeE8s ? earlier : undefined;
  }

  return toStakeTransfer(nextIndex);
};

export const stakeNeuron = async ({
  rootCanisterId,
  amount,
  account,
}: {
  rootCanisterId: Principal;
  amount: number;
  account: Account;
}): Promise<{
  success: boolean;
  unknownOutcome?: boolean;
  alreadySent?: boolean;
  // Set after a successful transfer: false if the neuron was not claimed.
  neuronClaimed?: boolean;
}> => {
  try {
    // TODO: Get identity depending on account to support HW accounts
    const identity = await getAuthenticatedIdentity();
    const controller = identity.getPrincipal();
    const stakeE8s = numberToE8s(amount);

    // The stakeNeuron function should not be called with an amount smaller than
    // the minimum stake. This check is only here to prevent people losing
    // tokens if the check is accidentally not done before, but does not provide
    // a proper error message.
    const paramsStore = get(snsParametersStore);
    const minimumStakeE8s = fromDefinedNullable(
      paramsStore[rootCanisterId.toText()]?.parameters
        ?.neuron_minimum_stake_e8s ?? []
    );
    if (stakeE8s < minimumStakeE8s) {
      throw new Error(
        "The caller should make sure the amount is at least the minimum stake"
      );
    }

    const stakeTransfer = await getStakeTransfer({
      rootCanisterId,
      identity,
      account,
      stakeE8s,
    });

    if (isNullish(stakeTransfer)) {
      toastsError({ labelKey: "error__sns.sns_stake_unconfirmed" });
      return { success: false, unknownOutcome: true };
    }

    const { subaccount, index, transfer, retryOnly } = stakeTransfer;

    // `transferTokens` shows its own errors.
    const { blockIndex, unknownOutcome, alreadySent, retryUnavailable } =
      await transferTokens({ ...transfer, retryOnly });

    // For example, another tab completed the earlier stake.
    if (retryUnavailable === true) {
      toastsError({ labelKey: "error__sns.sns_stake_unconfirmed" });
      return { success: false, unknownOutcome: true };
    }

    if (isNullish(blockIndex)) {
      return { success: false, unknownOutcome };
    }

    try {
      // If the neuron exists already, governance only refreshes it.
      await claimNeuron({
        rootCanisterId,
        identity,
        memo: index,
        controller,
        subaccount,
      });
    } catch (err: unknown) {
      console.error(err);
      toastsShow({
        level: "warn",
        labelKey: "error__sns.sns_stake_claim_failed",
      });
      return { success: true, alreadySent, neuronClaimed: false };
    }

    // The stake is done, so a failed load must not look like a failed stake.
    try {
      await loadSnsNeurons({ rootCanisterId, certified: true });
    } catch (err: unknown) {
      toastsError(
        toToastError({
          err,
          fallbackErrorLabelKey: "error.sns_neurons_load",
        })
      );
    }

    return { success: true, alreadySent, neuronClaimed: true };
  } catch (err) {
    toastsError(
      toToastError({
        err,
        fallbackErrorLabelKey: "error__sns.sns_stake",
      })
    );
    return { success: false };
  }
};

/**
 * Makes a call to add a followee to the neuron for a specific topic
 *
 * The new set of followees needs to be calculated before the call.
 *
 * Shows toasts error if:
 * - The new followee is already in the neuron.
 * - The new followee is the same neuron.
 * - The call throws an error.
 *
 * @param {Object} params
 * @param {Principal} params.rootCanisterId
 * @param {SnsNeuron} params.neuron
 * @param {SnsNeuronId} params.followee
 * @param {bigint} params.functionId
 * @returns
 */
export const addFollowee = async ({
  neuron,
  functionId,
  followeeHex,
  rootCanisterId,
}: {
  neuron: SnsGovernanceDid.Neuron;
  functionId: bigint;
  followeeHex: string;
  rootCanisterId: Principal;
}): Promise<{ success: boolean }> => {
  const identity = await getSnsNeuronIdentity();
  const followee: SnsGovernanceDid.NeuronId = {
    id: arrayOfNumberToUint8Array(hexStringToBytes(followeeHex)),
  };

  const topicFollowees = followeesByFunction({ neuron, functionId });
  // Do not allow to add a neuron id who is already followed
  if (
    topicFollowees?.find(
      ({ id }) => subaccountToHexString(id) === followeeHex
    ) !== undefined
  ) {
    toastsError({
      labelKey: "new_followee.already_followed",
    });
    return { success: false };
  }
  try {
    const followeeNeuron = await querySnsNeuron({
      identity,
      rootCanisterId,
      neuronId: followee,
      certified: false,
    });
    if (followeeNeuron === undefined) {
      toastsError({
        labelKey: "new_followee.followee_does_not_exist",
        substitutions: {
          $neuronId: followeeHex,
        },
      });
      return { success: false };
    }

    const newFollowees: SnsGovernanceDid.NeuronId[] =
      topicFollowees === undefined ? [followee] : [...topicFollowees, followee];

    await setFollowees({
      rootCanisterId,
      identity,
      // We can cast it because we already checked that the neuron id is not undefined
      neuronId: fromNullable(neuron.id) as SnsGovernanceDid.NeuronId,
      functionId,
      followees: newFollowees,
    });

    return { success: true };
  } catch (error: unknown) {
    toastsError({
      labelKey: "error__sns.sns_add_followee",
      err: error,
    });
    return { success: false };
  }
};

/**
 * Makes a call to set the followees for a neuron for a specific topics.
 */
export const setFollowing = async ({
  rootCanisterId,
  neuronId,
  followings,
}: {
  rootCanisterId: Principal;
  neuronId: SnsGovernanceDid.NeuronId;
  followings: SnsTopicFollowing[];
}): Promise<{ success: boolean; error?: unknown }> => {
  const identity = await getSnsNeuronIdentity();

  try {
    const topicFollowing = followings.map(({ topic, followees }) => ({
      topic: snsTopicKeyToTopic(topic) as SnsGovernanceDid.Topic,
      followees,
    }));
    await setFollowingApi({
      identity,
      neuronId,
      rootCanisterId,
      topicFollowing,
    });

    return { success: true };
  } catch (error: unknown) {
    return { success: false, error };
  }
};

/**
 * Makes a call to remove a followee to the neuron for a specific ns function.
 *
 * The new set of followees needs to be calculated before the call.
 *
 * Shows toasts error if:
 * - The followee is not in the list of followees.
 * - The call throws an error.
 *
 * @param {Object} params
 * @param {Principal} params.rootCanisterId
 * @param {SnsNeuron} params.neuron
 * @param {SnsNeuronId} params.followee
 * @param {bigint} params.functionId
 * @returns
 */
export const removeFollowee = async ({
  neuron,
  functionId,
  followee,
  rootCanisterId,
}: {
  neuron: SnsGovernanceDid.Neuron;
  functionId: bigint;
  followee: SnsGovernanceDid.NeuronId;
  rootCanisterId: Principal;
}): Promise<{ success: boolean }> => {
  const identity = await getSnsNeuronIdentity();
  const followeeHex = subaccountToHexString(followee.id);

  const topicFollowees = followeesByFunction({ neuron, functionId });
  // Do not allow to unfollow a neuron who is not a followee
  if (
    topicFollowees?.find(
      ({ id }) => subaccountToHexString(id) === followeeHex
    ) === undefined
  ) {
    toastsError({
      labelKey: "new_followee.neuron_not_followee",
    });
    return { success: false };
  }
  try {
    const newFollowees: SnsGovernanceDid.NeuronId[] = topicFollowees?.filter(
      ({ id }) => subaccountToHexString(id) !== followeeHex
    );

    await setFollowees({
      rootCanisterId,
      identity,
      // We can cast it because we already checked that the neuron id is not undefined
      neuronId: fromNullable(neuron.id) as SnsGovernanceDid.NeuronId,
      functionId,
      followees: newFollowees,
    });

    return { success: true };
  } catch (error: unknown) {
    toastsError({
      labelKey: "error__sns.sns_remove_followee",
      err: error,
    });
    return { success: false };
  }
};

export const removeNsFunctionFollowees = async ({
  neuron,
  functionId,
  rootCanisterId,
}: {
  neuron: SnsGovernanceDid.Neuron;
  functionId: bigint;
  rootCanisterId: Principal;
}): Promise<{ success: boolean }> => {
  const identity = await getSnsNeuronIdentity();

  try {
    await setFollowees({
      rootCanisterId,
      identity,
      neuronId: fromDefinedNullable(neuron.id),
      functionId,
      followees: [],
    });

    return { success: true };
  } catch (error: unknown) {
    toastsError({
      labelKey: "error__sns.sns_remove_followee",
      err: error,
    });
    return { success: false };
  }
};

export const stakeMaturity = async ({
  neuronId,
  rootCanisterId,
  percentageToStake,
}: {
  neuronId: SnsGovernanceDid.NeuronId;
  rootCanisterId: Principal;
  percentageToStake: number;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();

    await stakeMaturityApi({
      neuronId,
      rootCanisterId,
      percentageToStake,
      identity,
    });

    return { success: true };
  } catch (err: unknown) {
    toastsError({
      labelKey: "error__sns.sns_stake_maturity",
      err,
    });

    return { success: false };
  }
};

export const disburseMaturity = async ({
  neuronId,
  rootCanisterId,
  percentageToDisburse,
  toAccountAddress,
}: {
  neuronId: SnsGovernanceDid.NeuronId;
  rootCanisterId: Principal;
  percentageToDisburse: number;
  toAccountAddress?: string;
}): Promise<{ success: boolean }> => {
  try {
    const identity = await getSnsNeuronIdentity();

    const toAccount = nonNullish(toAccountAddress)
      ? decodeIcrcAccount(toAccountAddress)
      : undefined;

    await disburseMaturityApi({
      neuronId,
      rootCanisterId,
      percentageToDisburse,
      identity,
      toAccount,
    });

    return { success: true };
  } catch (err: unknown) {
    toastsError({
      labelKey: "error__sns.sns_disburse_maturity",
      err,
    });

    return { success: false };
  }
};

export const toggleAutoStakeMaturity = async ({
  neuron,
  neuronId,
  rootCanisterId,
}: {
  neuron: SnsGovernanceDid.Neuron;
  neuronId: SnsGovernanceDid.NeuronId;
  rootCanisterId: Principal;
}): Promise<{ success: boolean; err?: string }> => {
  try {
    const identity = await getSnsNeuronIdentity();

    await autoStakeMaturityApi({
      neuronId,
      rootCanisterId,
      identity,
      autoStake: !hasAutoStakeMaturityOn(neuron),
    });

    return { success: true };
  } catch (err) {
    toastsError({
      labelKey: "error__sns.sns_stake_maturity",
      err,
    });

    return { success: false };
  }
};

export const makeDummyProposals = async ({
  neuronId,
  rootCanisterId,
}: {
  neuronId: SnsGovernanceDid.NeuronId;
  rootCanisterId: Principal;
}): Promise<void> => {
  try {
    const identity = await getSnsNeuronIdentity();

    await makeSnsDummyProposals({
      neuronId,
      rootCanisterId,
      identity,
    });

    // reload actionable proposals
    await loadActionableProposalsForSns(rootCanisterId);

    toastsSuccess({
      labelKey: "neuron_detail.dummy_proposal_success",
    });
  } catch (err) {
    toastsError({
      labelKey: "error.dummy_proposal",
      err,
    });
  }
};
