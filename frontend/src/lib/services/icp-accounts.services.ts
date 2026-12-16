import {
  createSubAccount,
  renameSubAccount as renameSubAccountApi,
} from "$lib/api/accounts.api";
import {
  queryAccountBalance,
  sendICP,
  sendIcpIcrc1,
} from "$lib/api/icp-ledger.api";
import { addAccount, queryAccount } from "$lib/api/nns-dapp.api";
import { AccountNotFoundError } from "$lib/canisters/nns-dapp/nns-dapp.errors";
import type { AccountDetails } from "$lib/canisters/nns-dapp/nns-dapp.types";
import {
  SYNC_ACCOUNTS_RETRY_MAX_ATTEMPTS,
  SYNC_ACCOUNTS_RETRY_SECONDS,
} from "$lib/constants/accounts.constants";
import { LEDGER_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import { FORCE_CALL_STRATEGY } from "$lib/constants/mockable.constants";
import { nnsAccountsListStore } from "$lib/derived/accounts-list.derived";
import { icpAccountsStore } from "$lib/derived/icp-accounts.derived";
import { mainTransactionFeeE8sStore } from "$lib/derived/main-transaction-fee.derived";
import type { LedgerIdentity } from "$lib/identities/ledger.identity";
import { getLedgerIdentityProxy } from "$lib/proxy/icp-ledger.services.proxy";
import { getAuthenticatedIdentity } from "$lib/services/auth.services";
import { queryAndUpdate } from "$lib/services/utils.services";
import {
  icpAccountBalancesStore,
  type IcpAccountBalancesStoreData,
  type SingleMutationIcpAccountBalancesStore,
} from "$lib/stores/icp-account-balances.store";
import {
  icpAccountDetailsStore,
  type IcpAccountDetailsStoreData,
} from "$lib/stores/icp-account-details.store";
import type { SingleMutationStore } from "$lib/stores/queued-store";
import { toastsError } from "$lib/stores/toasts.store";
import type { Account, AccountIdentifierText } from "$lib/types/account";
import type { NewTransaction } from "$lib/types/transaction";
import {
  findAccount,
  getAccountByPrincipal,
  invalidIcpAddress,
  invalidIcrcAddress,
  toIcpAccountIdentifier,
} from "$lib/utils/accounts.utils";
import { isForceCallStrategy } from "$lib/utils/call.utils";
import { isUnknownOutcomeError, toToastError } from "$lib/utils/error.utils";
import {
  encodeMemoToIcp,
  encodeMemoToIcrc1,
  isValidIcpMemo,
  isValidIcrc1Memo,
} from "$lib/utils/icp-transactions.utils";
import {
  clearTransferAttempt,
  hasTransferAttempt,
  resumeTransferAttempt,
  startTransferAttempt,
  toTransferKey,
  type TransferAttempt,
} from "$lib/utils/transfer-attempts.utils";
import {
  cancelPoll,
  poll,
  pollingCancelled,
  pollingLimit,
} from "$lib/utils/utils";
import { ICPToken, TokenAmount, isNullish, nonNullish } from "@dfinity/utils";
import {
  TxCreatedInFutureError,
  TxDuplicateError,
  TxTooOldError,
} from "@icp-sdk/canisters/ledger/icp";
import { decodeIcrcAccount } from "@icp-sdk/canisters/ledger/icrc";
import type { Identity } from "@icp-sdk/core/agent";
import { get } from "svelte/store";

type AccountStoresData = {
  accountDetailsData: IcpAccountDetailsStoreData;
  balancesData: IcpAccountBalancesStoreData;
  certified: boolean;
};

// Exported for testing purposes
export const getOrCreateAccount = async ({
  identity,
  certified,
}: {
  identity: Identity;
  certified: boolean;
}): Promise<AccountDetails> => {
  try {
    return await queryAccount({ certified, identity });
  } catch (error) {
    if (error instanceof AccountNotFoundError) {
      // Ensure account exists in NNSDapp Canister
      // https://github.com/dfinity/nns-dapp/blob/main/rs/src/accounts_store.rs#L271
      // https://github.com/dfinity/nns-dapp/blob/main/rs/src/accounts_store.rs#L232
      await addAccount(identity);
      return queryAccount({ certified, identity });
    }
    throw error;
  }
};

const loadAccountsStoresData = async ({
  identity,
  certified,
}: {
  identity: Identity;
  certified: boolean;
}): Promise<AccountStoresData> => {
  // Helper
  const getAccountBalance = (identifierString: string): Promise<bigint> =>
    queryAccountBalance({
      identity,
      certified,
      icpAccountIdentifier: identifierString,
    });

  const accountDetails: AccountDetails = await getOrCreateAccount({
    identity,
    certified,
  });

  const accountIdentifiers = getAccountIdentifiers(accountDetails);

  const balancesData = Object.fromEntries(
    await Promise.all(
      accountIdentifiers.map(async (accountIdentifier) => [
        accountIdentifier,
        {
          balanceE8s: await getAccountBalance(accountIdentifier),
          certified,
        },
      ])
    )
  );

  return {
    accountDetailsData: {
      accountDetails,
      certified,
    },
    balancesData,
    certified,
  };
};

type SyncAccontsErrorHandler = (params: {
  mutableBalancesStore: SingleMutationIcpAccountBalancesStore;
  mutableAccountDetailsStore: SingleMutationStore<
    IcpAccountDetailsStoreData | undefined
  >;
  err: unknown;
  certified: boolean;
}) => void;

/**
 * Default error handler for syncAccounts.
 *
 * Ignores non-certified errors.
 * Resets accountsStore and shows toast for certified errors.
 */
const defaultErrorHandlerAccounts: SyncAccontsErrorHandler = ({
  mutableBalancesStore,
  mutableAccountDetailsStore,
  err,
  certified,
}: {
  mutableBalancesStore: SingleMutationIcpAccountBalancesStore;
  mutableAccountDetailsStore: SingleMutationStore<
    IcpAccountDetailsStoreData | undefined
  >;
  err: unknown;
  certified: boolean;
}) => {
  if (!certified) {
    return;
  }

  mutableAccountDetailsStore.set({ data: undefined, certified });
  mutableBalancesStore.reset({ certified });

  toastsError(
    toToastError({
      err,
      fallbackErrorLabelKey: "error.accounts_not_found",
    })
  );
};

/**
 * Loads the account data using the ledger and the nns dapp canister.
 */
const syncAccountsWithErrorHandler = (
  errorHandler: SyncAccontsErrorHandler
): Promise<void> => {
  const mutableBalancesStore =
    icpAccountBalancesStore.getSingleMutationIcpAccountBalancesStore(
      FORCE_CALL_STRATEGY
    );
  const mutableAccountDetailsStore =
    icpAccountDetailsStore.getSingleMutationStore(FORCE_CALL_STRATEGY);
  return queryAndUpdate<AccountStoresData, unknown>({
    request: (options) => loadAccountsStoresData(options),
    onLoad: ({ response: { accountDetailsData, balancesData, certified } }) => {
      mutableAccountDetailsStore.set({ data: accountDetailsData, certified });
      mutableBalancesStore.set({ data: balancesData, certified });
    },
    onError: ({ error: err, certified }) => {
      console.error(err);

      errorHandler({
        mutableBalancesStore,
        mutableAccountDetailsStore,
        err,
        certified,
      });
    },
    logMessage: "Syncing Accounts",
    strategy: FORCE_CALL_STRATEGY,
  });
};

export const syncAccounts = () =>
  syncAccountsWithErrorHandler(defaultErrorHandlerAccounts);

const ignoreErrors: SyncAccontsErrorHandler = () => undefined;

/**
 * This function is called on app load to sync the accounts.
 *
 * It ignores errors and does not show any toasts. Accounts will be synced again.
 */
export const initAccounts = () => syncAccountsWithErrorHandler(ignoreErrors);

/**
 * Queries the balance of an account and loads it in the store.
 *
 * If `accountIdentifier` is not in the store, it will do nothing.
 */
export const loadBalance = async ({
  accountIdentifier,
}: {
  accountIdentifier: AccountIdentifierText;
}): Promise<void> => {
  const strategy = FORCE_CALL_STRATEGY;
  const mutableStore =
    icpAccountBalancesStore.getSingleMutationIcpAccountBalancesStore(strategy);
  return queryAndUpdate<bigint, unknown>({
    request: ({ identity, certified }) =>
      queryAccountBalance({
        identity,
        certified,
        icpAccountIdentifier: toIcpAccountIdentifier(accountIdentifier),
      }),
    onLoad: ({ certified, response: balanceE8s }) => {
      mutableStore.setBalance({
        certified,
        accountIdentifier,
        balanceE8s,
      });
    },
    onError: ({ error: err, certified }) => {
      console.error(err);

      if (!certified && strategy !== "query") {
        return;
      }

      toastsError({
        ...toToastError({
          err,
          fallbackErrorLabelKey: "error.query_balance",
        }),
        substitutions: { $accountId: accountIdentifier },
      });
    },
    logMessage: `Syncing Balance for ${accountIdentifier}`,
    strategy,
  });
};

export const addSubAccount = async ({
  name,
}: {
  name: string;
}): Promise<void> => {
  try {
    const identity: Identity = await getAuthenticatedIdentity();

    await createSubAccount({ name, identity });

    await syncAccounts();
  } catch (err: unknown) {
    toastsError(
      toToastError({
        err,
        fallbackErrorLabelKey: "error__account.create_subaccount",
      })
    );
  }
};

const toIcpTransferKey = ({
  sourceIdentifier,
  to,
  amountE8s,
  feeE8s,
  icpMemo,
  icrc1Memo,
}: {
  sourceIdentifier: string;
  to: string;
  amountE8s: bigint;
  feeE8s: bigint;
  icpMemo?: bigint;
  icrc1Memo?: Uint8Array;
}): string =>
  toTransferKey({
    ledgerCanisterId: LEDGER_CANISTER_ID.toText(),
    source: sourceIdentifier,
    destination: toIcpAccountIdentifier(to).toLowerCase(),
    amount: amountE8s,
    fee: feeE8s,
    // A legacy transfer with no memo uses the memo 0.
    memo: nonNullish(icrc1Memo) ? `icrc1:${icrc1Memo}` : `icp:${icpMemo ?? 0n}`,
  });

/**
 * True if a retry of this transfer with no memo would reuse the timestamp of
 * an earlier attempt, so that the ledger can reject it as a duplicate.
 */
export const hasPendingIcpTransfer = ({
  sourceAccount,
  destinationAddress,
  amount,
}: {
  sourceAccount: Account;
  destinationAddress: string;
  amount: number;
}): boolean => {
  try {
    return hasTransferAttempt(
      toIcpTransferKey({
        sourceIdentifier: sourceAccount.identifier,
        to: destinationAddress,
        amountE8s: TokenAmount.fromNumber({ amount, token: ICPToken }).toE8s(),
        feeE8s: get(mainTransactionFeeE8sStore),
      })
    );
  } catch (err) {
    console.error(err);
    return false;
  }
};

export const transferICP = async ({
  sourceAccount,
  destinationAddress: to,
  amount,
  memo,
  retryOnly = false,
}: NewTransaction & {
  // Sends only if it reuses the timestamp of a saved attempt.
  retryOnly?: boolean;
}): Promise<{
  success: boolean;
  err?: string;
  alreadySent?: boolean;
  unknownOutcome?: boolean;
  // Set if `retryOnly` is true and no saved attempt was found.
  retryUnavailable?: boolean;
}> => {
  let attempt: TransferAttempt | undefined;

  try {
    const { identifier, subAccount } = sourceAccount;

    const identity: Identity = await getAccountIdentity(identifier);

    const tokenAmount = TokenAmount.fromNumber({ amount, token: ICPToken });

    const validIcrcAddress = !invalidIcrcAddress(to);
    const validIcpAddress = !invalidIcpAddress(to);

    // UI validates addresses and disable form if not compliant. Therefore, this issue should unlikely happen.
    if (!validIcrcAddress && !validIcpAddress) {
      toastsError({
        labelKey: "error.address_not_icp_icrc_valid",
      });
      return { success: false };
    }

    const feeE8s = get(mainTransactionFeeE8sStore);

    // Validation happens at the UI level. No invalid memo should reach this point.
    const icpMemo =
      validIcpAddress && nonNullish(memo) && isValidIcpMemo(memo)
        ? encodeMemoToIcp(memo)
        : undefined;

    const icrc1Memo =
      validIcrcAddress && nonNullish(memo) && isValidIcrc1Memo(memo)
        ? encodeMemoToIcrc1(memo)
        : undefined;

    const transferKey = toIcpTransferKey({
      sourceIdentifier: identifier,
      to,
      amountE8s: tokenAmount.toE8s(),
      feeE8s,
      icpMemo,
      icrc1Memo,
    });
    attempt = retryOnly
      ? await resumeTransferAttempt(transferKey)
      : await startTransferAttempt(transferKey);

    if (isNullish(attempt)) {
      return { success: false, retryUnavailable: true };
    }
    const { createdAt } = attempt;

    await (validIcrcAddress
      ? sendIcpIcrc1({
          identity,
          to: decodeIcrcAccount(to),
          fromSubAccount: subAccount && new Uint8Array(subAccount),
          amount: tokenAmount,
          fee: feeE8s,
          icrc1Memo,
          createdAt,
        })
      : sendICP({
          identity,
          to,
          fromSubAccount: subAccount,
          amount: tokenAmount.toE8s(),
          fee: feeE8s,
          memo: icpMemo,
          createdAt,
        }));

    await clearTransferAttempt(attempt);

    await loadTransferBalances({ identifier, to });

    return { success: true };
  } catch (err) {
    const { identifier } = sourceAccount;

    // Only a call with the same timestamp, from this tab or another tab, can be the duplicate.
    if (nonNullish(attempt) && err instanceof TxDuplicateError) {
      await clearTransferAttempt(attempt);
      await loadTransferBalances({ identifier, to });

      return { success: true, alreadySent: true };
    }

    const unknownOutcome = isUnknownOutcomeError(err);

    // The ledger rejects the timestamp itself, so the next attempt needs a new one.
    // After other errors, a call with the same timestamp, for example in another tab, can still execute.
    if (
      nonNullish(attempt) &&
      (err instanceof TxTooOldError || err instanceof TxCreatedInFutureError)
    ) {
      await clearTransferAttempt(attempt);
    }

    const result = transferError(err);

    if (unknownOutcome) {
      await loadTransferBalances({ identifier, to });

      return { ...result, unknownOutcome: true };
    }

    return result;
  }
};

const loadTransferBalances = async ({
  identifier,
  to,
}: {
  identifier: AccountIdentifierText;
  to: string;
}): Promise<void> => {
  // Transfer can be to one of the user's account.
  const toAccount = findAccount({
    identifier: to,
    accounts: get(nnsAccountsListStore),
  });

  // TODO: GIX-1704 use ICRC
  await Promise.all([
    loadBalance({ accountIdentifier: identifier }),
    nonNullish(toAccount)
      ? loadBalance({ accountIdentifier: to })
      : Promise.resolve(),
  ]);
};

const transferError = (err: unknown): { success: boolean; err?: string } => {
  let labelKey = "error.transaction_error";
  if (err instanceof TxTooOldError) {
    labelKey = "error.transaction_too_old";
  } else if (err instanceof TxCreatedInFutureError) {
    labelKey = "error.transaction_created_in_future";
  } else if (isUnknownOutcomeError(err)) {
    labelKey = "error.transaction_unknown_outcome";
  }
  toastsError(
    toToastError({
      err,
      fallbackErrorLabelKey: labelKey,
    })
  );

  return { success: false, err: labelKey };
};

export const getAccountIdentity = async (
  identifier: string
): Promise<Identity | LedgerIdentity> => {
  const account: Account | undefined = findAccount({
    identifier,
    accounts: get(nnsAccountsListStore),
  });

  if (account?.type === "hardwareWallet") {
    return getLedgerIdentityProxy(identifier);
  }

  return getAuthenticatedIdentity();
};

export const getAccountIdentityByPrincipal = async (
  principalString: string
): Promise<Identity | LedgerIdentity | undefined> => {
  const accounts = get(icpAccountsStore);
  const account = getAccountByPrincipal({
    principal: principalString,
    accounts,
  });
  if (account === undefined) {
    return;
  }
  return getAccountIdentity(account.identifier);
};

export const renameSubAccount = async ({
  newName,
  selectedAccount,
}: {
  newName: string;
  selectedAccount: Account | undefined;
}): Promise<{ success: boolean; err?: string }> => {
  if (isNullish(selectedAccount)) {
    return renameError({ labelKey: "error.rename_subaccount_no_account" });
  }

  const { type, identifier } = selectedAccount;

  if (type !== "subAccount") {
    return renameError({ labelKey: "error.rename_subaccount_type" });
  }

  try {
    const identity: Identity = await getAuthenticatedIdentity();

    await renameSubAccountApi({
      newName,
      identity,
      subIcpAccountIdentifier: toIcpAccountIdentifier(identifier),
    });

    await syncAccounts();

    return { success: true };
  } catch (err: unknown) {
    return renameError({ labelKey: "error.rename_subaccount", err });
  }
};

const renameError = ({
  labelKey,
  err,
}: {
  labelKey: string;
  err?: unknown;
}): { success: boolean; err?: string } => {
  toastsError(
    toToastError({
      err,
      fallbackErrorLabelKey: labelKey,
    })
  );

  return { success: false, err: labelKey };
};

const getAccountIdentifiers = (accountDetails: AccountDetails) => [
  accountDetails.account_identifier,
  ...accountDetails.sub_accounts.map(
    ({ account_identifier }) => account_identifier
  ),
  ...accountDetails.hardware_wallet_accounts.map(
    ({ account_identifier }) => account_identifier
  ),
];

const accountsHaveBalance = (accountDetails: AccountDetails) => {
  const accountIdentifiers = getAccountIdentifiers(accountDetails);
  const balances = get(icpAccountBalancesStore);

  return accountIdentifiers.every((accountIdentifier) => {
    const balanceData = balances[accountIdentifier];
    return (
      nonNullish(balanceData) &&
      (balanceData.certified || isForceCallStrategy())
    );
  });
};

const ACCOUNTS_RETRY_MILLIS = SYNC_ACCOUNTS_RETRY_SECONDS * 1000;
const pollAccountsId = Symbol("poll-accounts");
const pollLoadAccounts = async (params: {
  identity: Identity;
  certified: boolean;
}): Promise<AccountStoresData> =>
  poll({
    fn: () => loadAccountsStoresData(params),
    // Any error is an unknown error and worth a retry
    shouldExit: () => false,
    pollId: pollAccountsId,
    useExponentialBackoff: true,
    maxAttempts: SYNC_ACCOUNTS_RETRY_MAX_ATTEMPTS,
    millisecondsToWait: ACCOUNTS_RETRY_MILLIS,
  });

/**
 * Loads accounts in the background and updates the store.
 *
 * If the accounts are already loaded and certified, it will skip the request.
 *
 * If the accounts are not certified or not present, it will poll the request until it succeeds.
 *
 * @param certified Whether the accounts should be requested as certified or not.
 */
export const pollAccounts = async (certified = true) => {
  const overrideCertified = isForceCallStrategy() ? false : certified;
  const accountDetailsData = get(icpAccountDetailsStore);

  // Skip if accounts are already loaded and certified
  if (
    nonNullish(accountDetailsData) &&
    (accountDetailsData.certified || isForceCallStrategy()) &&
    accountsHaveBalance(accountDetailsData.accountDetails)
  ) {
    return;
  }

  const strategy = overrideCertified ? "update" : "query";
  const mutableAccountDetailsStore =
    icpAccountDetailsStore.getSingleMutationStore(strategy);
  const mutableBalancesStore =
    icpAccountBalancesStore.getSingleMutationIcpAccountBalancesStore(strategy);
  try {
    const identity = await getAuthenticatedIdentity();
    const { accountDetailsData, balancesData } = await pollLoadAccounts({
      identity,
      certified: overrideCertified,
    });
    mutableAccountDetailsStore.set({
      data: accountDetailsData,
      certified: overrideCertified,
    });
    mutableBalancesStore.set({
      data: balancesData,
      certified: overrideCertified,
    });
  } catch (err) {
    mutableBalancesStore.cancel();
    // Don't show error if polling was cancelled
    if (pollingCancelled(err)) {
      return;
    }
    const errorKey = pollingLimit(err)
      ? "error.accounts_not_found_poll"
      : "error.accounts_not_found";
    toastsError(
      toToastError({
        err,
        fallbackErrorLabelKey: errorKey,
      })
    );
  }
};

export const cancelPollAccounts = () => cancelPoll(pollAccountsId);
