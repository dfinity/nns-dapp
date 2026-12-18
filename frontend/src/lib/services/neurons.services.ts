import { governanceApiService } from "$lib/api-services/governance.api-service";
import { makeDummyProposals as makeDummyProposalsApi } from "$lib/api/dev.api";
import { queryAccountBalance } from "$lib/api/icp-ledger.api";
import type { SubAccountArray } from "$lib/canisters/nns-dapp/nns-dapp.types";
import {
  GOVERNANCE_CANISTER_ID,
  OWN_CANISTER_ID_TEXT,
} from "$lib/constants/canister-ids.constants";
import { IS_TESTNET } from "$lib/constants/environment.constants";
import {
  CANDID_PARSER_VERSION,
  SNS_SUPPORT_VERSION,
} from "$lib/constants/ledger-app.constants";
import { FORCE_CALL_STRATEGY } from "$lib/constants/mockable.constants";
import { icpAccountsStore } from "$lib/derived/icp-accounts.derived";
import { mainTransactionFeeE8sStore } from "$lib/derived/main-transaction-fee.derived";
import { neuronMinimumStakeE8sStore } from "$lib/derived/network-economics.derived";
import { definedNeuronsStore } from "$lib/derived/neurons.derived";
import type { LedgerIdentity } from "$lib/identities/ledger.identity";
import { getLedgerIdentityProxy } from "$lib/proxy/icp-ledger.services.proxy";
import { loadActionableProposals } from "$lib/services/actionable-proposals.services";
import { getAuthenticatedIdentity } from "$lib/services/auth.services";
import {
  getAccountIdentity,
  getAccountIdentityByPrincipal,
  hasPendingIcpTransfer,
  loadBalance,
  transferICP,
} from "$lib/services/icp-accounts.services";
import { assertLedgerVersion } from "$lib/services/icp-ledger.services";
import { loadNetworkEconomicsParameters } from "$lib/services/network-economics.services";
import {
  queryAndUpdate,
  type QueryAndUpdateStrategy,
} from "$lib/services/utils.services";
import { authStore } from "$lib/stores/auth.store";
import { startBusy, stopBusy } from "$lib/stores/busy.store";
import { checkedNeuronSubaccountsStore } from "$lib/stores/checked-neurons.store";
import { neuronsStore } from "$lib/stores/neurons.store";
import {
  toastsError,
  toastsShow,
  toastsSuccess,
} from "$lib/stores/toasts.store";
import type { Account } from "$lib/types/account";
import { NotEnoughAmountError } from "$lib/types/common.errors";
import {
  CannotBeMerged,
  NotAuthorizedNeuronError,
  NotFoundError,
} from "$lib/types/neurons.errors";
import {
  assertEnoughAccountFunds,
  isAccountHardwareWallet,
} from "$lib/utils/accounts.utils";
import { isLastCall } from "$lib/utils/env.utils";
import {
  errorToString,
  mapNeuronErrorToToastMessage,
} from "$lib/utils/error.utils";
import { translate } from "$lib/utils/i18n.utils";
import {
  canBeMerged,
  followeesByTopic,
  getRefreshRefusedMinimumStakeE8s,
  hasAutoStakeMaturityOn,
  hasJoinedCommunityFund,
  isEnoughToStakeNeuron,
  isHotKeyControllable,
  isIdentityController,
  isNeuronControlledByHardwareWallet,
  minimumTopUpForRefreshE8s,
  userAuthorizedNeuron,
  validTopUpAmount,
} from "$lib/utils/neuron.utils";
import {
  addNnsNeuronToFollowingsByTopics,
  getNnsTopicFollowings,
  removeNnsNeuronFromFollowingsByTopics,
} from "$lib/utils/nns-topics.utils";
import { formatTokenE8s, numberToE8s } from "$lib/utils/token.utils";
import { isNullish, nonNullish } from "@dfinity/utils";
import type {
  AccountIdentifierHex,
  IcpIndexDid,
} from "@icp-sdk/canisters/ledger/icp";
import {
  NeuronVisibility,
  Topic,
  memoToNeuronAccountIdentifier,
  type FolloweesForTopic,
  type Neuron,
  type NeuronId,
  type NeuronInfo,
} from "@icp-sdk/canisters/nns";
import { AnonymousIdentity, type Identity } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { get } from "svelte/store";

const getIdentityAndNeuronHelper = async (
  neuronId: NeuronId
): Promise<{ identity: Identity; neuron: NeuronInfo }> => {
  const currentIdentity = await getAuthenticatedIdentity();
  const neuron = await getNeuron({ neuronId, identity: currentIdentity });

  if (neuron === undefined) {
    throw new NotFoundError();
  }

  return {
    neuron,
    identity: currentIdentity,
  };
};
/**
 * Return single neuron from neuronsStore or fetch it (in case of page reload or direct navigation to neuron-detail page)
 *
 * forceFetch: boolean. Forces to make a call to the canister to get the neuron again.
 */
const getNeuron = async ({
  neuronId,
  identity,
  certified = false,
  forceFetch = false,
}: {
  neuronId: NeuronId;
  identity: Identity;
  certified?: boolean;
  forceFetch?: boolean;
}): Promise<NeuronInfo | undefined> => {
  if (forceFetch) {
    return governanceApiService.queryNeuron({ neuronId, identity, certified });
  }
  const neuron = getNeuronFromStore(neuronId);

  return (
    neuron ||
    governanceApiService.queryNeuron({ neuronId, identity, certified })
  );
};

export const getNeuronFromStore = (
  neuronId: NeuronId
): NeuronInfo | undefined =>
  get(definedNeuronsStore).find((neuron) => neuron.neuronId === neuronId);

// Exported to be tested
export const getIdentityOfControllerByNeuronId = async (
  neuronId: NeuronId
): Promise<Identity> => {
  const { neuron, identity } = await getIdentityAndNeuronHelper(neuronId);

  if (
    neuron.fullNeuron === undefined ||
    neuron.fullNeuron.controller === undefined
  ) {
    throw new NotAuthorizedNeuronError("Neuron has no controller");
  }

  // Check whether identity from authStore is controller
  if (neuron.fullNeuron.controller === identity.getPrincipal().toText()) {
    return identity;
  }

  // If identity form authStore is not the controller, check also accounts.
  const neuronIdentity = await getAccountIdentityByPrincipal(
    neuron.fullNeuron.controller
  );
  if (neuronIdentity === undefined) {
    throw new NotAuthorizedNeuronError();
  }
  // `getAccountIdentityByPrincipal` returns the current user identity (because of `getIdentity`) if the account is not a Ledger device.
  // If we enable visiting neurons which are not ours, we will need this service to throw `NotAuthorizedNeuronError`.
  if (isIdentityController({ neuron, identity: neuronIdentity })) {
    return neuronIdentity;
  }

  throw new NotAuthorizedNeuronError();
};

const getStakeNeuronPropsByAccount = ({
  account,
  accountIdentity,
}: {
  account: Account;
  accountIdentity: Identity;
}): {
  ledgerCanisterIdentity: LedgerIdentity | Identity;
  identity: LedgerIdentity | Identity;
  controller: Principal;
  fromSubAccount?: SubAccountArray;
} => {
  if (isAccountHardwareWallet(account)) {
    // The software of the Ledger device cannot sign the call to the governance canister to claim the neuron.
    // Therefore we use an `AnonymousIdentity`.
    return {
      ledgerCanisterIdentity: accountIdentity,
      identity: new AnonymousIdentity(),
      controller: accountIdentity.getPrincipal(),
    };
  }
  return {
    ledgerCanisterIdentity: accountIdentity,
    identity: accountIdentity,
    controller: accountIdentity.getPrincipal(),
    fromSubAccount: "subAccount" in account ? account.subAccount : undefined,
  };
};

/**
 * Uses governance api to create a neuron and adds it to the store
 *
 * @param {Object} params
 * @param {amount} params.amount the new neuron value. a number that will be converted to ICP.
 * @param {account} params.account the source account for the neuron - i.e. the account that will be linked with the neuron and that provides the ICP.
 * @param {loadNeuron} [params.loadNeuron=true] load the neuron and update the neurons store once created.
 */
export const stakeNeuron = async ({
  amount,
  account,
  loadNeuron = true,
  asPublicNeuron,
}: {
  amount: number;
  account: Account;
  loadNeuron?: boolean;
  asPublicNeuron?: boolean;
}): Promise<NeuronId | undefined> => {
  try {
    const stake = numberToE8s(amount);
    assertEnoughAccountFunds({
      account,
      amountUlps: stake,
    });

    if (!isEnoughToStakeNeuron({ stakeE8s: stake })) {
      toastsError({
        labelKey: "error.amount_not_enough_stake_neuron",
      });
      return;
    }

    const accountIdentity = await getAccountIdentity(account.identifier);
    const isHardwareWallet = isAccountHardwareWallet(account);
    if (isHardwareWallet && "flagUpcomingStakeNeuron" in accountIdentity) {
      // TODO: Find a better solution than setting a flag.
      accountIdentity.flagUpcomingStakeNeuron();
    }
    const { ledgerCanisterIdentity, controller, fromSubAccount, identity } =
      getStakeNeuronPropsByAccount({ account, accountIdentity });
    const fee = get(mainTransactionFeeE8sStore);

    const newNeuronId = await governanceApiService.stakeNeuron({
      stake,
      identity,
      ledgerCanisterIdentity,
      controller,
      fromSubAccount,
      fee,
    });

    if (asPublicNeuron) {
      try {
        await governanceApiService.changeNeuronVisibility({
          neuronIds: [newNeuronId],
          visibility: NeuronVisibility.Public,
          identity: accountIdentity,
        });
      } catch (_) {
        toastsError({
          labelKey: "neurons.create_as_public_neuron_failure",
        });
      }
    }

    if (loadNeuron) {
      await getAndLoadNeuron(newNeuronId);
    }

    return newNeuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));
    return;
  }
};

// Goes up with each `listNeurons` call. A response is out of date when a later
// call wrote certified neurons to the store, or reset the store after a failed
// load. So an older response cannot replace newer certified neurons.
let listNeuronsCallCount = 0;
let latestCertifiedListNeuronsCall = 0;
// False when that latest write is the reset after a failed load.
let latestCertifiedHasNeurons = false;

// Returns a check that is true when a `listNeurons` call that starts after this
// point wrote certified neurons or reset the store. Then the store has newer
// neurons than a single neuron that is loaded from this point.
const startSingleNeuronLoad = () => {
  const callsAtStart = listNeuronsCallCount;
  return () => latestCertifiedListNeuronsCall > callsAtStart;
};

/**
 * This gets all neurons linked to the current user's principal, even those with a stake of 0. And adds them to the store
 *
 * @param {Object} params
 * @param {callback} params.callback an optional callback that is called when a response writes the store (certified or not), or with `true` when a later call already wrote certified neurons. Useful for example to close synchronously a busy spinner once all data have been fetched.
 */
export const listNeurons = async ({
  callback,
  strategy,
}: {
  callback?: (certified: boolean) => void;
  strategy?: QueryAndUpdateStrategy;
} = {}): Promise<void> => {
  const callStrategy = strategy ?? FORCE_CALL_STRATEGY;
  const makesUpdateCall = callStrategy !== "query";
  listNeuronsCallCount += 1;
  const call = listNeuronsCallCount;
  const isOutdated = () => latestCertifiedListNeuronsCall > call;
  // Data of a query-only call does not replace certified neurons.
  const isQueryOverCertified = () =>
    !makesUpdateCall && get(neuronsStore).certified === true;
  // The certified neurons of a later call are also the certified neurons of
  // this call.
  const reportLaterCertifiedNeurons = (certified: boolean) => {
    if (certified && latestCertifiedHasNeurons) {
      callback?.(true);
    }
  };

  return queryAndUpdate<NeuronInfo[], unknown>({
    strategy: callStrategy,
    request: ({ certified, identity }) =>
      governanceApiService.queryNeurons({
        certified,
        identity,
        includeEmptyNeurons: false,
      }),
    onLoad: async ({ response: neurons, certified }) => {
      if (isQueryOverCertified()) {
        return;
      }
      if (isOutdated()) {
        reportLaterCertifiedNeurons(certified);
        return;
      }

      neuronsStore.setNeurons({ neurons, certified });
      if (certified) {
        latestCertifiedListNeuronsCall = call;
        latestCertifiedHasNeurons = true;
      }

      callback?.(certified);
    },
    onError: ({ error, certified, strategy }) => {
      if (!isLastCall({ strategy, certified }) || isQueryOverCertified()) {
        return;
      }
      if (isOutdated()) {
        reportLaterCertifiedNeurons(certified);
        return;
      }

      // Explicitly handle only UPDATE errors
      neuronsStore.setNeurons({ neurons: [], certified });
      if (makesUpdateCall) {
        latestCertifiedListNeuronsCall = call;
        latestCertifiedHasNeurons = false;
      }

      toastsError({
        labelKey: "error.get_neurons",
        err: error,
      });
    },
    logMessage: "listNeurons",
  });
};

// We always want to call this with the user identity
export const getAndLoadNeuron = async (neuronId: NeuronId) => {
  const identity = await getAuthenticatedIdentity();
  const isOutdated = startSingleNeuronLoad();
  const neuron: NeuronInfo | undefined = await getNeuron({
    neuronId,
    identity,
    certified: true,
    forceFetch: true,
  });
  if (!neuron) {
    throw new NotFoundError();
  }
  if (!userAuthorizedNeuron(neuron)) {
    throw new NotAuthorizedNeuronError(
      `User not authorized to access neuron ${neuronId}`
    );
  }
  if (isOutdated()) {
    return;
  }
  neuronsStore.pushNeurons({ neurons: [neuron], certified: true });
};

export const updateDelay = async ({
  neuronId,
  dissolveDelayInSeconds,
}: {
  neuronId: NeuronId;
  dissolveDelayInSeconds: number;
}): Promise<NeuronId | undefined> => {
  try {
    const neuronIdentity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);
    await governanceApiService.increaseDissolveDelay({
      neuronId,
      dissolveDelayInSeconds,
      identity: neuronIdentity,
    });

    await getAndLoadNeuron(neuronId);

    return neuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));
    // To inform there was an error
    return undefined;
  }
};

export const toggleCommunityFund = async (
  neuron: NeuronInfo
): Promise<NeuronId | undefined> => {
  try {
    const { identity } = await getIdentityAndNeuronHelper(neuron.neuronId);

    if (hasJoinedCommunityFund(neuron)) {
      await governanceApiService.leaveCommunityFund({
        neuronId: neuron.neuronId,
        identity,
      });
    } else {
      await governanceApiService.joinCommunityFund({
        neuronId: neuron.neuronId,
        identity,
      });
    }

    await getAndLoadNeuron(neuron.neuronId);

    return neuron.neuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    // To inform there was an error
    return undefined;
  }
};

export const toggleAutoStakeMaturity = async (
  neuron: NeuronInfo
): Promise<{ success: boolean; err?: string }> => {
  try {
    const { neuronId } = neuron;

    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await assertLedgerVersion({
      identity,
      minVersion: CANDID_PARSER_VERSION,
    });

    await governanceApiService.autoStakeMaturity({
      neuronId,
      identity,
      autoStake: !hasAutoStakeMaturityOn(neuron),
    });

    await getAndLoadNeuron(neuron.neuronId);

    return { success: true };
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));
    return { success: false, err: errorToString(err) };
  }
};

const checkCanBeMerged = async ({
  sourceNeuronId,
  targetNeuronId,
}: {
  sourceNeuronId: NeuronId;
  targetNeuronId: NeuronId;
}): Promise<{ sourceNeuron: NeuronInfo; targetNeuron: NeuronInfo }> => {
  const { neuron: sourceNeuron } =
    await getIdentityAndNeuronHelper(sourceNeuronId);
  const { neuron: targetNeuron } =
    await getIdentityAndNeuronHelper(targetNeuronId);
  const { isValid, messageKey } = canBeMerged([sourceNeuron, targetNeuron]);
  if (!isValid) {
    throw new CannotBeMerged(
      translate({ labelKey: messageKey ?? "error.governance_error" })
    );
  }
  return { sourceNeuron, targetNeuron };
};

export const mergeNeurons = async ({
  sourceNeuronId,
  targetNeuronId,
}: {
  sourceNeuronId: NeuronId;
  targetNeuronId: NeuronId;
}): Promise<NeuronId | undefined> => {
  let success = false;
  try {
    const { targetNeuron } = await checkCanBeMerged({
      sourceNeuronId,
      targetNeuronId,
    });

    const identity: Identity =
      await getIdentityOfControllerByNeuronId(targetNeuronId);
    const accounts = get(icpAccountsStore);
    if (
      isNeuronControlledByHardwareWallet({ neuron: targetNeuron, accounts })
    ) {
      await assertLedgerVersion({
        identity,
        minVersion: CANDID_PARSER_VERSION,
      });
    }

    await governanceApiService.mergeNeurons({
      sourceNeuronId,
      targetNeuronId,
      identity,
    });
    success = true;

    await listNeurons();

    return targetNeuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    // To inform there was an error
    return success ? targetNeuronId : undefined;
  }
};

export const simulateMergeNeurons = async ({
  sourceNeuronId,
  targetNeuronId,
}: {
  sourceNeuronId: NeuronId;
  targetNeuronId: NeuronId;
}): Promise<NeuronInfo | undefined> => {
  try {
    await checkCanBeMerged({
      sourceNeuronId,
      targetNeuronId,
    });

    const identity: Identity = await getAuthenticatedIdentity();

    return await governanceApiService.simulateMergeNeurons({
      sourceNeuronId,
      targetNeuronId,
      identity,
    });
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));
    // To inform there was an error
    return undefined;
  }
};

// This service is used to add a "hotkey" - i.e. delegate the control of a neuron to NNS-dapp - to a neuron created with the Ledger device.
// It uses the auth identity - i.e. the identity of the current user - as principal of the new hotkey.
// Once the neuron delegated, it adds it to the neuron store so that user can find this neuron in the "Neurons" tab as well
// Note: it does not reload the all neurons store but "only" query (updated call) and push the newly attached neuron to the store
export const addHotkeyForHardwareWalletNeuron = async ({
  neuronId,
  accountIdentifier,
}: {
  neuronId: NeuronId;
  accountIdentifier: string;
}): Promise<{ success: boolean; err?: string }> => {
  try {
    startBusy({
      initiator: "add-hotkey-neuron",
      labelKey: "busy_screen.pending_approval_hw",
    });

    const identity: Identity = await getAuthenticatedIdentity();
    const ledgerIdentity = await getLedgerIdentityProxy(accountIdentifier);

    await governanceApiService.addHotkey({
      neuronId,
      identity: ledgerIdentity,
      principal: identity.getPrincipal(),
    });

    await getAndLoadNeuron(neuronId);

    stopBusy("add-hotkey-neuron");

    toastsSuccess({
      labelKey: "neurons.add_user_as_hotkey_success",
    });

    return { success: true };
  } catch (err) {
    // TODO: Manage edge cases https://dfinity.atlassian.net/browse/L2-526

    stopBusy("add-hotkey-neuron");

    const toastMsg = mapNeuronErrorToToastMessage(err);

    toastsShow(toastMsg);

    // To inform there was an error
    return { success: false, err: toastMsg.labelKey };
  }
};

export const addHotkey = async ({
  neuronId,
  principal,
}: {
  neuronId: NeuronId;
  principal: Principal;
}): Promise<NeuronId | undefined> => {
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await governanceApiService.addHotkey({ neuronId, identity, principal });

    await getAndLoadNeuron(neuronId);

    return neuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    // To inform there was an error
    return undefined;
  }
};

export const removeHotkey = async ({
  neuronId,
  principalString,
}: {
  neuronId: NeuronId;
  principalString: string;
}): Promise<NeuronId | undefined> => {
  let principal: Principal | undefined = undefined;
  try {
    principal = Principal.fromText(principalString);
  } catch {
    toastsError({
      labelKey: "neuron_detail.invalid_hotkey",
    });
    return;
  }
  let removed = false;
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await governanceApiService.removeHotkey({ neuronId, identity, principal });
    removed = true;

    await getAndLoadNeuron(neuronId);

    return neuronId;
  } catch (err) {
    if (removed && err instanceof NotAuthorizedNeuronError) {
      // There is no need to get the identity unless removing the hotkey succeeded
      // and it was `getAndLoadNeuron` that threw the error.
      const currentIdentityPrincipal = (await getAuthenticatedIdentity())
        .getPrincipal()
        .toText();
      // This happens when a user removes itself from the hotkeys.
      return principalString === currentIdentityPrincipal
        ? neuronId
        : undefined;
    }

    toastsShow(mapNeuronErrorToToastMessage(err));

    // To inform there was an error
    return undefined;
  }
};

export const splitNeuron = async ({
  neuron,
  amount,
}: {
  neuron: NeuronInfo;
  amount: number;
}): Promise<NeuronId | undefined> => {
  try {
    const identity: Identity = await getIdentityOfControllerByNeuronId(
      neuron.neuronId
    );
    const accounts = get(icpAccountsStore);
    if (isNeuronControlledByHardwareWallet({ neuron, accounts })) {
      await assertLedgerVersion({
        identity,
        minVersion: SNS_SUPPORT_VERSION,
      });
    }

    const feeE8s = get(mainTransactionFeeE8sStore);
    const amountE8s = numberToE8s(amount) + feeE8s;

    if (!isEnoughToStakeNeuron({ stakeE8s: amountE8s, feeE8s })) {
      throw new NotEnoughAmountError();
    }

    await governanceApiService.splitNeuron({
      neuronId: neuron.neuronId,
      identity,
      amount: amountE8s,
    });

    await listNeurons();

    return neuron.neuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));
    return undefined;
  }
};

export const disburse = async ({
  neuronId,
  toAccountId,
}: {
  neuronId: NeuronId;
  toAccountId: string;
}): Promise<{ success: boolean }> => {
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await governanceApiService.disburse({ neuronId, toAccountId, identity });

    await Promise.all([
      loadBalance({ accountIdentifier: toAccountId }),
      listNeurons(),
    ]);

    return { success: true };
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    return { success: false };
  }
};

const refreshVotingPower = async (neuronId: NeuronId): Promise<void> => {
  const neuron = getNeuronFromStore(neuronId);
  const accounts = get(icpAccountsStore);

  // Should not happen
  if (isNullish(neuron)) throw new Error("No neuron in store");

  const identity: Identity =
    isNeuronControlledByHardwareWallet({
      neuron,
      accounts,
    }) ||
    isHotKeyControllable({
      neuron,
      identity: get(authStore).identity,
    })
      ? await getAuthenticatedIdentity()
      : await getIdentityOfControllerByNeuronId(neuronId);
  await governanceApiService.refreshVotingPower({ neuronId, identity });
};

export const refreshVotingPowerForNeurons = async ({
  neuronIds,
}: {
  neuronIds: NeuronId[];
}): Promise<{ successCount: number }> => {
  const responses = await Promise.allSettled(neuronIds.map(refreshVotingPower));
  let successCount = 0;
  responses.forEach((r, i) => {
    if (r.status === "rejected") {
      console.error(`Failed to refresh neuronId ${neuronIds[i]}`, r.reason);
    } else {
      successCount++;
    }
  });

  if (successCount > 0) {
    await listNeurons();
  }

  if (successCount < neuronIds.length) {
    // We display a generic error message if at least one neuron fails,
    // as the updated neuron states will be reflected in the UI
    // (e.g., the list of inactive neurons and their tags).
    toastsError({
      labelKey: "error.refresh_voting_power",
    });
  }

  return { successCount };
};

export const stakeMaturity = async ({
  neuronId,
  percentageToStake,
}: {
  neuronId: NeuronId;
  percentageToStake: number;
}): Promise<{ success: boolean }> => {
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await assertLedgerVersion({
      identity,
      minVersion: CANDID_PARSER_VERSION,
    });

    await governanceApiService.stakeMaturity({
      neuronId,
      percentageToStake,
      identity,
    });

    await getAndLoadNeuron(neuronId);

    return { success: true };
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    return { success: false };
  }
};

export const spawnNeuron = async ({
  neuronId,
  percentageToSpawn,
}: {
  neuronId: NeuronId;
  percentageToSpawn?: number;
}): Promise<NeuronId | undefined> => {
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    const newNeuronId = await governanceApiService.spawnNeuron({
      neuronId,
      percentageToSpawn,
      identity,
    });

    await listNeurons();

    return newNeuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    return undefined;
  }
};

export const disburseMaturity = async ({
  neuronId,
  percentageToDisburse,
  toAccountIdentifier,
}: {
  neuronId: NeuronId;
  percentageToDisburse: number;
  toAccountIdentifier?: AccountIdentifierHex;
}): Promise<{ success: boolean }> => {
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await governanceApiService.disburseMaturity({
      neuronId,
      percentageToDisburse,
      identity,
      toAccountIdentifier,
    });

    // TODO(disburse-maturity): Consider calling reloadNeuron. The other neurons shouldn't be affected by disbursement.
    await listNeurons();

    return { success: true };
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    return { success: false };
  }
};

export const startDissolving = async (
  neuronId: NeuronId
): Promise<NeuronId | undefined> => {
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await governanceApiService.startDissolving({ neuronId, identity });

    await getAndLoadNeuron(neuronId);

    return neuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    return undefined;
  }
};

export const stopDissolving = async (
  neuronId: NeuronId
): Promise<NeuronId | undefined> => {
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);

    await governanceApiService.stopDissolving({ neuronId, identity });

    await getAndLoadNeuron(neuronId);

    return neuronId;
  } catch (err) {
    toastsShow(mapNeuronErrorToToastMessage(err));

    return undefined;
  }
};

const setFolloweesHelper = async ({
  neuron,
  topic,
  followees,
}: {
  neuron: NeuronInfo | undefined;
  topic: Topic;
  followees: NeuronId[];
}) => {
  if (neuron === undefined) {
    throw new NotFoundError(
      "Neuron not found in store. We can't check authorization to set followees."
    );
  }
  // We try to control by hotkey by default
  let identity: Identity = await getAuthenticatedIdentity();
  if (!isHotKeyControllable({ neuron, identity })) {
    identity = await getIdentityOfControllerByNeuronId(neuron.neuronId);
  }
  // ManageNeuron topic followes can only be handled by controllers
  if (topic === Topic.NeuronManagement) {
    identity = await getIdentityOfControllerByNeuronId(neuron.neuronId);
  }
  await governanceApiService.setFollowees({
    identity,
    neuronId: neuron.neuronId,
    topic,
    followees,
  });
  await getAndLoadNeuron(neuron.neuronId);
};

const setFollowingHelper = async ({
  neuron,
  topicFollowing,
  onNoChanges,
}: {
  neuron: NeuronInfo | undefined;
  topicFollowing: FolloweesForTopic[];
  onNoChanges?: () => void;
}) => {
  if (neuron === undefined) {
    throw new NotFoundError(
      "Neuron not found in store. We can't check authorization to set followees."
    );
  }

  if (topicFollowing.length === 0) {
    onNoChanges?.();
    return;
  }

  let identity: Identity = await getAuthenticatedIdentity();

  if (!isHotKeyControllable({ neuron, identity })) {
    identity = await getIdentityOfControllerByNeuronId(neuron.neuronId);
  }

  // ManageNeuron topic followees can only be handled by controllers
  if (topicFollowing.some(({ topic }) => topic === Topic.NeuronManagement)) {
    identity = await getIdentityOfControllerByNeuronId(neuron.neuronId);
  }

  await governanceApiService.setFollowing({
    identity,
    neuronId: neuron.neuronId,
    topicFollowing,
  });

  await getAndLoadNeuron(neuron.neuronId);
};

export const addFollowee = async ({
  neuronId,
  topic,
  followee,
}: {
  neuronId: NeuronId;
  topic: Topic;
  followee: NeuronId;
}): Promise<void> => {
  const neuron = getNeuronFromStore(neuronId);

  const topicFollowees = followeesByTopic({ neuron, topic });
  // Do not allow to add a neuron id who is already followed
  if (topicFollowees !== undefined && topicFollowees.includes(followee)) {
    toastsError({
      labelKey: "new_followee.already_followed",
    });
    return;
  }

  const newFollowees: NeuronId[] =
    topicFollowees === undefined ? [followee] : [...topicFollowees, followee];

  await setFolloweesHelper({
    neuron,
    topic,
    followees: newFollowees,
  });
};

export const setFollowing = async ({
  neuronId,
  topics,
  followee,
}: {
  neuronId: NeuronId;
  topics: Topic[];
  followee: NeuronId;
}): Promise<void> => {
  const neuron = getNeuronFromStore(neuronId);
  const topicFollowing = isNullish(neuron)
    ? []
    : addNnsNeuronToFollowingsByTopics({
        followings: getNnsTopicFollowings(neuron),
        topics,
        neuronId: followee,
      });

  await setFollowingHelper({
    neuron,
    topicFollowing,
  });
};

export const removeFollowing = async ({
  neuronId,
  topics,
  followee,
}: {
  neuronId: NeuronId;
  topics: Topic[];
  followee: NeuronId;
}): Promise<void> => {
  const neuron = getNeuronFromStore(neuronId);
  const topicFollowing = isNullish(neuron)
    ? []
    : removeNnsNeuronFromFollowingsByTopics({
        followings: getNnsTopicFollowings(neuron),
        topics,
        neuronId: followee,
      });

  await setFollowingHelper({
    neuron,
    topicFollowing,
    onNoChanges: () =>
      toastsError({
        labelKey: "error.followee_does_not_exist",
      }),
  });
};

export const removeFollowee = async ({
  neuronId,
  topic,
  followee,
}: {
  neuronId: NeuronId;
  topic: Topic;
  followee: NeuronId;
}): Promise<void> => {
  const neuron = getNeuronFromStore(neuronId);

  const topicFollowees: NeuronId[] | undefined = followeesByTopic({
    neuron,
    topic,
  });
  if (topicFollowees === undefined) {
    // Followee in that topic does not exist.
    toastsError({
      labelKey: "error.followee_does_not_exist",
    });
    return;
  }
  const newFollowees: NeuronId[] = topicFollowees.filter(
    (id) => id !== followee
  );
  await setFolloweesHelper({
    neuron,
    topic,
    followees: newFollowees,
  });
};

/**
 * Get from store or query a neuron and apply the result to the callback (`setNeuron`).
 * The function propagate error to the toast and call an optional callback in case of error.
 */
export const loadNeuron = ({
  neuronId,
  forceFetch = false,
  setNeuron,
  handleError,
  strategy,
}: {
  neuronId: NeuronId;
  forceFetch?: boolean;
  setNeuron: (params: { neuron: NeuronInfo; certified: boolean }) => void;
  handleError?: () => void;
  strategy?: QueryAndUpdateStrategy;
}): Promise<void> => {
  const catchError = (err: unknown) => {
    if (err instanceof NotFoundError) {
      toastsError({
        labelKey: "error.neuron_not_found",
        err,
      });
    } else {
      toastsError({
        labelKey: "error.neuron_load",
        err,
      });
    }

    handleError?.();
  };

  return queryAndUpdate<NeuronInfo | undefined, unknown>({
    strategy,
    request: (options) =>
      getNeuron({
        neuronId,
        forceFetch,
        ...options,
      }),
    onLoad: async ({ response: neuron, certified }) => {
      if (neuron === undefined) {
        catchError(new NotFoundError(`Neuron with id ${neuronId} not found`));
        return;
      }
      setNeuron({ neuron, certified });
    },
    onError: ({ error, certified, strategy }) => {
      console.error(error);

      if (!isLastCall({ strategy, certified })) {
        return;
      }
      catchError(error);
    },
    logMessage: "loadNeuron",
  });
};

interface NeuronRefreshResult {
  refreshed: boolean;
  // Set if governance refused the refresh because the caller is not the
  // controller and the top-up is below the minimum stake.
  refusedMinimumStakeE8s?: bigint;
}

// Never rejects, so that a failed reload does not block the next reload of the
// same neuron.
const claimOrRefreshAndLoadNeuron = async (
  neuronId: NeuronId
): Promise<NeuronRefreshResult> => {
  let refreshResult: NeuronRefreshResult;
  try {
    const identity = await getAuthenticatedIdentity();
    // To update the neuron stake with the subaccount balance
    await governanceApiService.claimOrRefreshNeuron({ identity, neuronId });
    refreshResult = { refreshed: true };
  } catch (err) {
    // The neuron is loaded anyway.
    console.error(err);
    refreshResult = {
      refreshed: false,
      refusedMinimumStakeE8s: getRefreshRefusedMinimumStakeE8s(err),
    };
  }

  try {
    const isOutdated = startSingleNeuronLoad();
    await loadNeuron({
      neuronId,
      forceFetch: true,
      strategy: "update",
      setNeuron: ({ neuron, certified }) => {
        if (isOutdated()) {
          return;
        }
        neuronsStore.pushNeurons({ neurons: [neuron], certified });
      },
    });
  } catch (err) {
    console.error(err);
  }

  return refreshResult;
};

// The governance canister rejects a claim or refresh while another command
// on the same neuron is in progress ("Neuron has an ongoing ledger update.").
const pendingNeuronReloads = new Map<NeuronId, Promise<NeuronRefreshResult>>();

// Resolves when the load attempt is complete, also if it failed.
// Reloads of the same neuron run one after the other.
export const reloadNeuron = (
  neuronId: NeuronId
): Promise<NeuronRefreshResult> => {
  const run = () => claimOrRefreshAndLoadNeuron(neuronId);
  const previous = pendingNeuronReloads.get(neuronId) ?? Promise.resolve();
  const reload = previous.then(run, run);
  pendingNeuronReloads.set(neuronId, reload);
  return reload.finally(() => {
    if (pendingNeuronReloads.get(neuronId) === reload) {
      pendingNeuronReloads.delete(neuronId);
    }
  });
};

const queryNeuronAccountBalance = (
  fullNeuron: Neuron,
  certified = false
): Promise<bigint> =>
  queryAccountBalance({
    icpAccountIdentifier: fullNeuron.accountIdentifier,
    identity: new AnonymousIdentity(),
    certified,
  });

const neuronNeedsRefresh = async (
  fullNeuron: Neuron,
  certified = false
): Promise<boolean> =>
  fullNeuron.cachedNeuronStake !==
  (await queryNeuronAccountBalance(fullNeuron, certified));

// Resolves to undefined if the balance cannot be read.
export const getNeuronAccountBalanceE8s = async (
  fullNeuron: Neuron | undefined
): Promise<bigint | undefined> => {
  if (isNullish(fullNeuron)) {
    return undefined;
  }
  try {
    return await queryNeuronAccountBalance(fullNeuron);
  } catch (err) {
    console.error(err);
    return undefined;
  }
};

const isNeuronStakeUpToDate = async (neuronId: NeuronId): Promise<boolean> => {
  const fullNeuron = get(neuronsStore).neurons?.find(
    (neuron) => neuron.neuronId === neuronId
  )?.fullNeuron;
  if (isNullish(fullNeuron)) {
    return false;
  }
  try {
    // Certified, because the result decides if the top-up shows success.
    return !(await neuronNeedsRefresh(fullNeuron, true));
  } catch (err) {
    console.error(err);
    return false;
  }
};

/**
 * Resolves to false, after an error toast, if the top-up would not increase
 * the stake because the session is not the neuron controller.
 */
const assertTopUpRefreshesStake = async ({
  neuron: neuronSnapshot,
  amount,
}: {
  neuron: NeuronInfo;
  amount: number;
}): Promise<boolean> => {
  // The stake can change while the form is open.
  const neuron =
    get(neuronsStore).neurons?.find(
      ({ neuronId }) => neuronId === neuronSnapshot.neuronId
    ) ?? neuronSnapshot;
  const identity = get(authStore).identity;
  if (
    isNullish(neuron.fullNeuron) ||
    isIdentityController({ neuron, identity })
  ) {
    return true;
  }

  // The app loads the parameters at startup, but that load can fail.
  if (isNullish(get(neuronMinimumStakeE8sStore))) {
    await loadNetworkEconomicsParameters();
  }
  const neuronMinimumStakeE8s = get(neuronMinimumStakeE8sStore);
  if (isNullish(neuronMinimumStakeE8s)) {
    toastsError({ labelKey: "error.top_up_neuron_minimum_unknown" });
    return false;
  }

  const minimumTopUpE8s = minimumTopUpForRefreshE8s({
    neuron,
    identity,
    neuronMinimumStakeE8s,
    neuronAccountBalanceE8s: await getNeuronAccountBalanceE8s(
      neuron.fullNeuron
    ),
  });
  if (nonNullish(minimumTopUpE8s) && numberToE8s(amount) < minimumTopUpE8s) {
    toastsError({
      labelKey: "error.amount_not_enough_top_up_not_controlled_neuron",
      substitutions: {
        $amount: formatTokenE8s({ value: minimumTopUpE8s, detailed: true }),
      },
    });
    return false;
  }
  return true;
};

export const topUpNeuron = async ({
  amount,
  neuron,
  sourceAccount,
}: {
  amount: number;
  neuron: NeuronInfo;
  sourceAccount: Account;
}): Promise<{
  success: boolean;
  unknownOutcome?: boolean;
  alreadySent?: boolean;
  // Set after a successful transfer: false if the stake was not refreshed.
  stakeRefreshed?: boolean;
}> => {
  if (neuron.fullNeuron?.accountIdentifier === undefined) {
    toastsError({
      labelKey: "error.neuron_account_not_found",
    });
    return { success: false };
  }

  // TODO: Check the amount when the user enters amount in the input field.
  // https://dfinity.atlassian.net/browse/GIX-798
  if (!validTopUpAmount({ neuron, amount })) {
    toastsError({
      labelKey: "error.amount_not_enough_top_up_neuron",
    });
    return { success: false };
  }

  // A retry of a saved attempt can only complete that attempt, so the
  // minimum for a new transfer does not apply.
  const isRetry = hasPendingIcpTransfer({
    sourceAccount,
    destinationAddress: neuron.fullNeuron.accountIdentifier,
    amount,
  });
  if (!isRetry && !(await assertTopUpRefreshesStake({ neuron, amount }))) {
    return { success: false };
  }

  const { success, unknownOutcome, alreadySent, retryUnavailable } =
    await transferICP({
      sourceAccount,
      destinationAddress: neuron.fullNeuron?.accountIdentifier,
      amount,
      // If the saved attempt expired in the meantime, a new transfer could be
      // below the minimum.
      retryOnly: isRetry,
    });

  if (retryUnavailable === true) {
    toastsError({ labelKey: "error.top_up_neuron_retry_expired" });
    return { success: false };
  }

  // After an unknown outcome, the stake can be already higher.
  if (!success && unknownOutcome !== true) {
    return { success, unknownOutcome, alreadySent };
  }

  const refreshResult = await reloadNeuron(neuron.neuronId);
  if (!success) {
    return { success, unknownOutcome, alreadySent };
  }

  // Governance also refuses a refresh if the stake already matches the
  // balance, for example after a retry of a transfer that was refreshed.
  const stakeRefreshed =
    refreshResult.refreshed ||
    (nonNullish(refreshResult.refusedMinimumStakeE8s) &&
      (await isNeuronStakeUpToDate(neuron.neuronId)));

  if (!stakeRefreshed) {
    toastsShow(
      nonNullish(refreshResult.refusedMinimumStakeE8s)
        ? {
            level: "warn",
            labelKey: "error.top_up_neuron_refresh_refused",
            substitutions: {
              $amount: formatTokenE8s({
                value: refreshResult.refusedMinimumStakeE8s,
              }),
            },
          }
        : {
            level: "warn",
            labelKey: "error.top_up_neuron_refresh_failed",
          }
    );
  }

  return {
    success,
    unknownOutcome,
    alreadySent,
    stakeRefreshed,
  };
};

export const refreshNeuronIfNeeded = async (
  neuron: NeuronInfo
): Promise<void> => {
  if (isNullish(neuron.fullNeuron)) {
    return;
  }
  const accountIdentifier = neuron.fullNeuron.accountIdentifier;

  // We only check neurons to recover from an interrupted top-up.
  // Doing this once per neuron per session is often enough.
  if (
    !checkedNeuronSubaccountsStore.addSubaccount({
      universeId: OWN_CANISTER_ID_TEXT,
      // It's not actually the subaccount but rather the full account
      // identifier. But ic-js doesn't expose the neuron's subaccount and it
      // really just needs to be a unique consistent identifier to avoid
      // checking too often.
      subaccountHex: accountIdentifier,
    })
  ) {
    return;
  }

  // Not certified: this is just a fallback. Worst case a malicious node
  // prevents us from refreshing the neuron but then it will be refreshed next
  // time.
  if (await neuronNeedsRefresh(neuron.fullNeuron)) {
    const { refreshed } = await reloadNeuron(neuron.neuronId);
    if (refreshed) {
      toastsSuccess({
        labelKey: "neuron_detail.neuron_stake_refreshed",
      });
    }
  }
};

const getMemosFromStakingTransactions = ({
  controller,
  transactions,
}: {
  controller: Principal;
  transactions: IcpIndexDid.TransactionWithId[];
}): {
  memo: bigint;
  accountIdentifier: string;
}[] => {
  return transactions
    .map(({ transaction }) => {
      const { memo } = transaction;
      if (memo === 0n) {
        return undefined;
      }
      const accountIdentifier = memoToNeuronAccountIdentifier({
        controller,
        memo,
        governanceCanisterId: GOVERNANCE_CANISTER_ID,
      }).toHex();
      // For a staking transaction, the transfer should be to the neuron account
      // derived from the memo.
      if (
        "Transfer" in transaction.operation &&
        transaction.operation.Transfer.to === accountIdentifier
      ) {
        return {
          memo,
          accountIdentifier,
        };
      }
    })
    .filter(nonNullish);
};

const claimNeuron = async ({
  memo,
  controller,
}: {
  memo: bigint;
  controller: Principal;
}) => {
  const neuronId = await governanceApiService.claimOrRefreshNeuronByMemo({
    memo,
    controller,
    identity: new AnonymousIdentity(),
  });
  if (isNullish(neuronId)) {
    // This is unexpected.
    throw new Error(
      "claimOrRefreshNeuronByMemo should either throw or return a neuronId."
    );
  }
  const isOutdated = startSingleNeuronLoad();
  await loadNeuron({
    neuronId,
    forceFetch: true,
    strategy: "update",
    setNeuron: ({ neuron, certified }) => {
      if (isOutdated()) {
        return;
      }
      neuronsStore.pushNeurons({ neurons: [neuron], certified });
    },
    handleError: () => {},
  });
};

// Scans the transactions to see if there are any staking transactions without a
// corresponding known neuron account.
export const claimNeuronsIfNeeded = async ({
  controller,
  transactions,
  neuronAccounts,
}: {
  controller: Principal;
  transactions: IcpIndexDid.TransactionWithId[];
  neuronAccounts: Set<string>;
}): Promise<void> => {
  const memos = getMemosFromStakingTransactions({
    controller,
    transactions,
  });
  for (const { memo, accountIdentifier } of memos) {
    // We only check neurons to recover from interrupted staking.
    // Doing this once per neuron per session is often enough.
    if (
      !checkedNeuronSubaccountsStore.addSubaccount({
        universeId: OWN_CANISTER_ID_TEXT,
        // It's not actually the subaccount but rather the full account
        // identifier. But ic-js doesn't expose the neuron's subaccount and it
        // really just needs to be a unique consistent identifier to avoid
        // checking too often.
        subaccountHex: accountIdentifier,
      })
    ) {
      return;
    }
    if (neuronAccounts.has(accountIdentifier)) {
      // Neuron already exists.
      continue;
    }
    try {
      await claimNeuron({
        memo,
        controller,
      });
    } catch (_) {
      // The neuron might already be disbursed. Regardless we did this in the
      // background so we don't want to bother the user with this.
    }
  }
};

export const makeDummyProposals = async (neuronId: NeuronId): Promise<void> => {
  // Only available in testnet
  if (!IS_TESTNET) {
    return;
  }
  try {
    const identity: Identity =
      await getIdentityOfControllerByNeuronId(neuronId);
    await makeDummyProposalsApi({
      neuronId,
      identity,
    });

    // reload actionable proposals
    await loadActionableProposals();

    toastsSuccess({
      labelKey: "neuron_detail.dummy_proposal_success",
    });
    return;
  } catch (error) {
    console.error(error);
    toastsShow(mapNeuronErrorToToastMessage(error));
  }
};

export const changeNeuronVisibility = async ({
  neurons,
  makePublic,
}: {
  neurons: NeuronInfo[];
  makePublic: boolean;
}): Promise<{ success: boolean }> => {
  const results = await Promise.all(
    neurons.map(async (neuron) => {
      try {
        const identity: Identity = await getIdentityOfControllerByNeuronId(
          neuron.neuronId
        );
        await governanceApiService.changeNeuronVisibility({
          neuronIds: [neuron.neuronId],
          identity,
          visibility: makePublic
            ? NeuronVisibility.Public
            : NeuronVisibility.Private,
        });
        await getAndLoadNeuron(neuron.neuronId);
        return true;
      } catch (err) {
        console.error(
          `Failed to change visibility for neuron ${neuron.neuronId}:`,
          err
        );
        return false;
      }
    })
  );

  const failedCount = results.filter((result) => result === false).length;

  if (failedCount === 0) {
    return { success: true };
  } else if (failedCount < neurons.length) {
    toastsError({
      labelKey: "neuron_detail.change_neuron_visibility_partial_failure",
      substitutions: {
        $failedCount: failedCount.toString(),
        $totalCount: neurons.length.toString(),
      },
    });
  } else {
    toastsError({
      labelKey: "neuron_detail.change_neuron_visibility_failure",
    });
  }
  return { success: false };
};
