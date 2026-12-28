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

// Each attempt has its own local storage item, which all tabs share.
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
 * Runs `update` with a Web Lock that all tabs share, so that no tab changes an
 * attempt between the read and the write of another tab.
 * Without the lock, for example without the Web Locks API, runs `withoutLock`.
 */
const withAttemptsLock = async <T>(
  update: () => T,
  withoutLock: () => T = update
): Promise<T> => {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (isNullish(locks)) {
    return withoutLock();
  }

  try {
    return await locks.request(StoreLocalStorageKey.TransferAttempts, update);
  } catch (err: unknown) {
    // `update` catches its own errors, so the lock request failed.
    console.error(err);
    return withoutLock();
  }
};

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
export const startTransferAttempt = (key: string): Promise<TransferAttempt> =>
  withAttemptsLock(() => {
    const itemKey = toItemKey(key);
    const saved = readAttempt(itemKey);
    const savedCreatedAt =
      nonNullish(saved) && isValidAttempt(saved) ? saved : undefined;
    const createdAt = savedCreatedAt ?? nowInBigIntNanoSeconds();

    writeAttempt({ itemKey, createdAt });

    return { key, createdAt, isRetry: nonNullish(savedCreatedAt) };
  });

/**
 * Returns the saved attempt of the key, or undefined if there is none.
 * Unlike `startTransferAttempt`, it never saves a new timestamp, so that no
 * other tab can reuse one.
 */
export const resumeTransferAttempt = (
  key: string
): Promise<TransferAttempt | undefined> =>
  withAttemptsLock(() => {
    const saved = readAttempt(toItemKey(key));
    return nonNullish(saved) && isValidAttempt(saved)
      ? { key, createdAt: saved, isRetry: true }
      : undefined;
  });

/** True if a retry with this key would reuse a saved timestamp. */
export const hasTransferAttempt = (key: string): boolean => {
  const saved = readAttempt(toItemKey(key));
  return nonNullish(saved) && isValidAttempt(saved);
};

/** Returns the keys of all the attempts that a retry would reuse. */
export const getTransferAttemptKeys = (): string[] => {
  try {
    return Object.keys(localStorage)
      .filter((itemKey) => itemKey.startsWith(ITEM_PREFIX))
      .map((itemKey) => itemKey.slice(ITEM_PREFIX.length))
      .filter(hasTransferAttempt);
  } catch (err: unknown) {
    console.error(err);
    return [];
  }
};

/** Keeps a newer attempt with the same key, for example from another tab. */
export const clearTransferAttempt = ({
  key,
  createdAt,
}: TransferAttempt): Promise<void> =>
  withAttemptsLock(() => {
    const itemKey = toItemKey(key);

    if (readAttempt(itemKey) === createdAt) {
      removeAttempt(itemKey);
    }
  });

/**
 * Removes the attempts that the ledger no longer deduplicates.
 * Without the lock, it could remove an attempt that another tab saves at the
 * same time, so it removes nothing.
 */
export const removeExpiredTransferAttempts = (): Promise<void> =>
  withAttemptsLock(
    () => {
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
    },
    () => undefined
  );
