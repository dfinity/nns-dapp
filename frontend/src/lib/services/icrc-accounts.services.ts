import {
  icrcTransfer,
  queryIcrcBalance,
  queryIcrcToken,
} from "$lib/api/icrc-ledger.api";
import { FORCE_CALL_STRATEGY } from "$lib/constants/mockable.constants";
import { failedExistentImportedTokenLedgerIdsStore } from "$lib/derived/imported-tokens.derived";
import { snsTokensByLedgerCanisterIdStore } from "$lib/derived/sns/sns-tokens.derived";
import {
  getAnonymousIdentity,
  getAuthenticatedIdentity,
} from "$lib/services/auth.services";
import {
  queryAndUpdate,
  type QueryAndUpdateStrategy,
} from "$lib/services/utils.services";
import { icrcAccountsStore } from "$lib/stores/icrc-accounts.store";
import { icrcTransactionsStore } from "$lib/stores/icrc-transactions.store";
import {
  failedImportedTokenLedgerIdsStore,
  importedTokensStore,
} from "$lib/stores/imported-tokens.store";
import { outOfCyclesCanistersStore } from "$lib/stores/out-of-cycles-canisters.store";
import { toastsError } from "$lib/stores/toasts.store";
import { tokensStore } from "$lib/stores/tokens.store";
import type { Account } from "$lib/types/account";
import type { IcrcTokenMetadata } from "$lib/types/icrc";
import { isLastCall } from "$lib/utils/env.utils";
import {
  isCanisterOutOfCyclesError,
  isUnknownOutcomeError,
  toToastError,
} from "$lib/utils/error.utils";
import { isImportedToken } from "$lib/utils/imported-tokens.utils";
import { ledgerErrorToToastError } from "$lib/utils/sns-ledger.utils";
import {
  clearTransferAttempt,
  hasTransferAttempt,
  resumeTransferAttempt,
  startTransferAttempt,
  toTransferKey,
  type TransferAttempt,
} from "$lib/utils/transfer-attempts.utils";
import { isNullish, nonNullish, uint8ArrayToHexString } from "@dfinity/utils";
import {
  IcrcTransferError,
  decodeIcrcAccount,
  encodeIcrcAccount,
  type IcrcLedgerDid,
} from "@icp-sdk/canisters/ledger/icrc";
import type { Identity } from "@icp-sdk/core/agent";
import type { Principal } from "@icp-sdk/core/principal";
import { get } from "svelte/store";

export const getIcrcAccountIdentity = (_: Account): Promise<Identity> => {
  // TODO: Support Ledger Devices
  return getAuthenticatedIdentity();
};

/// Fetch token metadata from the icrc1 ledger canister.
export const getIcrcTokenMetaData = async ({
  ledgerCanisterId,
}: {
  ledgerCanisterId: Principal;
}): Promise<IcrcTokenMetadata> => {
  return queryIcrcToken({
    // The ledger canister ID is unverified user input, so the call must not
    // carry the user principal. The token metadata is public data.
    identity: getAnonymousIdentity(),
    canisterId: ledgerCanisterId,
    certified: false,
  });
};

export const loadIcrcToken = ({
  ledgerCanisterId,
  certified = true,
}: {
  ledgerCanisterId: Principal;
  certified?: boolean;
}) => {
  if (ledgerCanisterId.toText() in get(snsTokensByLedgerCanisterIdStore)) {
    // SNS tokens are derived from aggregator data instead.
    return;
  }
  if (
    get(failedExistentImportedTokenLedgerIdsStore).includes(
      ledgerCanisterId.toText()
    )
  ) {
    // Ensures that imported tokens that failed to load are not fetched again.
    return;
  }

  const currentToken = get(tokensStore)[ledgerCanisterId.toText()];

  if (nonNullish(currentToken) && (currentToken.certified || !certified)) {
    return;
  }

  return queryAndUpdate<IcrcTokenMetadata, unknown>({
    strategy: certified ? FORCE_CALL_STRATEGY : "query",
    identityType: "current",
    request: ({ certified, identity }) =>
      queryIcrcToken({
        identity,
        canisterId: ledgerCanisterId,
        certified,
      }),
    onLoad: async ({ response: token, certified }) =>
      tokensStore.setToken({ certified, canisterId: ledgerCanisterId, token }),
    onError: ({ error: err, certified, strategy }) => {
      // Explicitly handle only UPDATE errors
      if (!isLastCall({ strategy, certified })) {
        return;
      }

      if (
        isImportedToken({
          ledgerCanisterId,
          importedTokens: get(importedTokensStore)?.importedTokens,
        })
      ) {
        // Do not display error toasts for imported tokens.
        // Failed imported tokens will be shown with a warning icon in the UI.
        failedImportedTokenLedgerIdsStore.add(ledgerCanisterId.toText());
      } else {
        toastsError({
          labelKey: "error.token_not_found",
          err,
        });
      }

      // Hide unproven data
      tokensStore.resetUniverse(ledgerCanisterId);
    },
    logMessage: "loadIcrcToken",
  });
};

/**
 * Return all the accounts for the given identity in the ledger canister.
 *
 * For now, it only returns the main account and no subaccounts.
 *
 * Once subaccounts are supported, this function should be updated to return all the accounts.
 */
const getAccounts = async ({
  identity,
  certified,
  ledgerCanisterId,
}: {
  identity: Identity;
  certified: boolean;
  ledgerCanisterId: Principal;
}): Promise<Account[]> => {
  // TODO: Support subaccounts
  const mainAccount = {
    owner: identity.getPrincipal(),
  };

  const balanceUlps = await queryIcrcBalance({
    identity,
    certified,
    canisterId: ledgerCanisterId,
    account: mainAccount,
  });

  return [
    {
      identifier: encodeIcrcAccount(mainAccount),
      principal: mainAccount.owner,
      balanceUlps,
      type: "main",
    },
  ];
};

/**
 * Waits for the certified response, because the modals copy the balance after this call.
 * On failure, keeps the cached accounts and tells the user that they can be out of date.
 */
const reloadAccountsAfterUnknownOutcome = async (
  ledgerCanisterId: Principal
): Promise<void> => {
  try {
    const certified = FORCE_CALL_STRATEGY !== "query";
    const accounts = await getAccounts({
      identity: await getAuthenticatedIdentity(),
      certified,
      ledgerCanisterId,
    });
    icrcAccountsStore.set({
      ledgerCanisterId,
      accounts: { accounts, certified },
    });
  } catch (err: unknown) {
    toastsError({ labelKey: "error.accounts_load", err });
  }
};

export const loadAccounts = async ({
  handleError,
  ledgerCanisterId,
  strategy = FORCE_CALL_STRATEGY,
}: {
  handleError?: () => void;
  ledgerCanisterId: Principal;
  strategy?: QueryAndUpdateStrategy;
}): Promise<void> => {
  if (
    get(failedExistentImportedTokenLedgerIdsStore).includes(
      ledgerCanisterId.toText()
    )
  ) {
    // Ensures that imported tokens that failed to load are not fetched again.
    return;
  }

  return queryAndUpdate<Account[], unknown>({
    strategy,
    request: ({ certified, identity }) =>
      getAccounts({ identity, certified, ledgerCanisterId }),
    onLoad: ({ response: accounts, certified }) => {
      // Do not remove for successful query calls in query-and-update strategy
      const isQueryCallOfAQueryAndUpdateCall =
        strategy === "query_and_update" && certified === false;
      // TODO(yhabib): reuse isLastCall instead of custom logic
      if (!isQueryCallOfAQueryAndUpdateCall) {
        outOfCyclesCanistersStore.delete(ledgerCanisterId.toString());
      }

      return icrcAccountsStore.set({
        ledgerCanisterId,
        accounts: {
          accounts,
          certified,
        },
      });
    },
    onError: ({ error: err, certified }) => {
      console.error(err);

      // TODO(yhabib): reuse isLastCall
      // Ignore error on query call only if there will be an update call
      if (certified !== true && strategy !== "query") {
        return;
      }

      // hide unproven data
      icrcAccountsStore.resetUniverse(ledgerCanisterId);
      icrcTransactionsStore.resetUniverse(ledgerCanisterId);

      const isCanisterOutOfCycles = isCanisterOutOfCyclesError(err);
      const isAnImportedToken = isImportedToken({
        ledgerCanisterId,
        importedTokens: get(importedTokensStore)?.importedTokens,
      });

      if (isCanisterOutOfCycles) {
        // TODO: Rename store to be generic
        outOfCyclesCanistersStore.add(ledgerCanisterId.toString());
      }

      if (isAnImportedToken) {
        failedImportedTokenLedgerIdsStore.add(ledgerCanisterId.toText());
      }

      if (!isCanisterOutOfCycles && !isAnImportedToken) {
        toastsError(
          toToastError({
            err,
            fallbackErrorLabelKey: "error.accounts_load",
          })
        );
      }

      handleError?.();
    },
    logMessage: "Syncing Accounts",
  });
};

export const syncAccounts = async ({
  ledgerCanisterId,
}: {
  ledgerCanisterId: Principal;
}) =>
  await Promise.all([
    loadAccounts({ ledgerCanisterId }),
    loadIcrcToken({ ledgerCanisterId }),
  ]);

///
/// These following services are implicitly covered by their consumers' services testing - i.e. ckbtc-accounts.services.spec and sns-accounts.services.spec
///

export interface IcrcTransferTokensUserParams {
  source: Account;
  destinationAddress: string;
  amountUlps: bigint;
  ledgerCanisterId: Principal;
  fee: bigint;
  memo?: Uint8Array;
}

const toIcrcTransferKey = ({
  source,
  destinationAddress,
  amountUlps,
  fee,
  ledgerCanisterId,
  memo,
}: IcrcTransferTokensUserParams): string =>
  toTransferKey({
    ledgerCanisterId: ledgerCanisterId.toText(),
    source: source.identifier,
    destination: encodeIcrcAccount(decodeIcrcAccount(destinationAddress)),
    amount: amountUlps,
    fee,
    memo: nonNullish(memo) ? uint8ArrayToHexString(memo) : undefined,
  });

/** True if `transferTokens` with these params would repeat an earlier attempt. */
export const hasPendingTokenTransfer = (
  params: IcrcTransferTokensUserParams
): boolean => hasTransferAttempt(toIcrcTransferKey(params));

export const transferTokens = async ({
  source,
  destinationAddress,
  amountUlps,
  fee,
  ledgerCanisterId,
  memo,
  retryOnly = false,
}: IcrcTransferTokensUserParams & {
  // Sends only if it reuses the timestamp of a saved attempt.
  retryOnly?: boolean;
}): Promise<{
  blockIndex: IcrcLedgerDid.BlockIndex | undefined;
  unknownOutcome?: boolean;
  alreadySent?: boolean;
  // Set if `retryOnly` is true and no saved attempt was found.
  retryUnavailable?: boolean;
}> => {
  let attempt: TransferAttempt | undefined;

  try {
    if (isNullish(fee)) {
      throw new Error("error.transaction_fee_not_found");
    }

    const identity: Identity = await getIcrcAccountIdentity(source);
    const to = decodeIcrcAccount(destinationAddress);

    const transferKey = toIcrcTransferKey({
      source,
      destinationAddress,
      amountUlps,
      fee,
      ledgerCanisterId,
      memo,
    });
    attempt = retryOnly
      ? await resumeTransferAttempt(transferKey)
      : await startTransferAttempt(transferKey);

    if (isNullish(attempt)) {
      return { blockIndex: undefined, retryUnavailable: true };
    }

    const blockIndex = await icrcTransfer({
      identity,
      to,
      fromSubAccount: source.subAccount,
      amount: amountUlps,
      fee,
      canisterId: ledgerCanisterId,
      createdAt: attempt.createdAt,
      memo,
    });

    await clearTransferAttempt(attempt);

    await loadAccounts({ ledgerCanisterId });

    return { blockIndex };
  } catch (err) {
    // Only a call with the same timestamp, from this tab or another tab, can be the duplicate.
    if (
      nonNullish(attempt) &&
      err instanceof IcrcTransferError &&
      "Duplicate" in err.errorType
    ) {
      await clearTransferAttempt(attempt);
      await loadAccounts({ ledgerCanisterId });

      return {
        blockIndex: err.errorType.Duplicate.duplicate_of,
        alreadySent: true,
      };
    }

    const unknownOutcome = isUnknownOutcomeError(err);

    // The ledger rejects the timestamp itself, so the next attempt needs a new one.
    // After other errors, a call with the same timestamp, for example in another tab, can still execute.
    if (
      nonNullish(attempt) &&
      err instanceof IcrcTransferError &&
      ("TooOld" in err.errorType || "CreatedInFuture" in err.errorType)
    ) {
      await clearTransferAttempt(attempt);
    }

    toastsError(
      ledgerErrorToToastError({
        fallbackErrorLabelKey: unknownOutcome
          ? "error.transaction_unknown_outcome"
          : "error.transaction_error",
        err,
      })
    );

    if (unknownOutcome) {
      await reloadAccountsAfterUnknownOutcome(ledgerCanisterId);
    }

    return { blockIndex: undefined, unknownOutcome };
  }
};
