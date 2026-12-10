import { LEDGER_DEDUPLICATION_WINDOW_NANOS } from "$lib/constants/accounts.constants";
import { StoreLocalStorageKey } from "$lib/constants/stores.constants";
import { nowInBigIntNanoSeconds } from "$lib/utils/date.utils";
import { isNullish, nonNullish, uint8ArrayToHexString } from "@dfinity/utils";
import { hashValue } from "@icp-sdk/core/agent";

export interface TransferAttempt {
  key: string;
  createdAt: bigint;
  isRetry: boolean;
}

// Each attempt has its own local storage item, which all tabs share. A write
// changes only the item of its own transfer, so it cannot remove the attempt
// of another transfer that another tab saves at the same time.
const ITEM_PREFIX = `${StoreLocalStorageKey.TransferAttempts}:`;

const toItemKey = (key: string): string => `${ITEM_PREFIX}${key}`;

const readAttempt = (itemKey: string): bigint | undefined => {
  try {
    const value = localStorage.getItem(itemKey);
    // Local storage can hold any value, so keep only a timestamp.
    return nonNullish(value) && /^\d+$/.test(value) ? BigInt(value) : undefined;
  } catch (err: unknown) {
    console.error(err);
    return undefined;
  }
};

const writeAttempt = ({
  itemKey,
  createdAt,
}: {
  itemKey: string;
  createdAt: bigint;
}) => {
  try {
    localStorage.setItem(itemKey, createdAt.toString());
  } catch (err: unknown) {
    console.error(err);
  }
};

const removeAttempt = (itemKey: string) => {
  try {
    localStorage.removeItem(itemKey);
  } catch (err: unknown) {
    console.error(err);
  }
};

const isValidAttempt = (createdAt: bigint): boolean =>
  nowInBigIntNanoSeconds() - createdAt < LEDGER_DEDUPLICATION_WINDOW_NANOS;

/**
 * Uses the fields that the ledger compares, except the timestamp, to detect a duplicate.
 * The key is a SHA-256 hash, so that local storage holds no payment details.
 */
export const toTransferKey = ({
  ledgerCanisterId,
  source,
  destination,
  amount,
  fee,
  memo,
}: {
  ledgerCanisterId: string;
  source: string;
  destination: string;
  amount: bigint;
  fee: bigint;
  memo?: string;
}): string =>
  uint8ArrayToHexString(
    hashValue(
      JSON.stringify([
        ledgerCanisterId,
        source,
        destination,
        amount.toString(),
        fee.toString(),
        memo,
      ])
    )
  );

/**
 * Saves the attempt before the call, so that it survives a page reload during the call.
 * A retry reuses the timestamp, so the ledger rejects it if an earlier attempt executed.
 */
export const startTransferAttempt = (key: string): TransferAttempt => {
  const itemKey = toItemKey(key);
  const saved = readAttempt(itemKey);
  const savedCreatedAt =
    nonNullish(saved) && isValidAttempt(saved) ? saved : undefined;
  const createdAt = savedCreatedAt ?? nowInBigIntNanoSeconds();

  writeAttempt({ itemKey, createdAt });

  return { key, createdAt, isRetry: nonNullish(savedCreatedAt) };
};

/** Keeps a newer attempt with the same key, for example from another tab. */
export const clearTransferAttempt = ({ key, createdAt }: TransferAttempt) => {
  const itemKey = toItemKey(key);

  if (readAttempt(itemKey) === createdAt) {
    removeAttempt(itemKey);
  }
};

/** Removes the attempts that the ledger no longer deduplicates. */
export const removeExpiredTransferAttempts = () => {
  let itemKeys: string[];
  try {
    itemKeys = Object.keys(localStorage).filter((itemKey) =>
      itemKey.startsWith(ITEM_PREFIX)
    );
  } catch (err: unknown) {
    console.error(err);
    return;
  }

  for (const itemKey of itemKeys) {
    const createdAt = readAttempt(itemKey);
    if (isNullish(createdAt) || !isValidAttempt(createdAt)) {
      removeAttempt(itemKey);
    }
  }
};
