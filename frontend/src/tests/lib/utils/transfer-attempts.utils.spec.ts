import { LEDGER_DEDUPLICATION_WINDOW_NANOS } from "$lib/constants/accounts.constants";
import { StoreLocalStorageKey } from "$lib/constants/stores.constants";
import { nowInBigIntNanoSeconds } from "$lib/utils/date.utils";
import {
  clearTransferAttempt,
  removeExpiredTransferAttempts,
  startTransferAttempt,
  toTransferKey,
} from "$lib/utils/transfer-attempts.utils";

describe("transfer-attempts.utils", () => {
  const params = {
    ledgerCanisterId: "ledger",
    source: "source",
    destination: "destination",
    amount: 100n,
    fee: 10n,
  };
  const key = toTransferKey(params);
  const windowMillis = Number(LEDGER_DEDUPLICATION_WINDOW_NANOS / 1_000_000n);

  const itemKey = (transferKey: string) =>
    `${StoreLocalStorageKey.TransferAttempts}:${transferKey}`;
  const saveFromOtherTab = (transferKey: string, createdAt: bigint) =>
    localStorage.setItem(itemKey(transferKey), createdAt.toString());

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000_000_000, toFake: ["Date"] });
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("toTransferKey", () => {
    it.each([
      ["ledgerCanisterId", { ledgerCanisterId: "other" }],
      ["source", { source: "other" }],
      ["destination", { destination: "other" }],
      ["amount", { amount: 101n }],
      ["fee", { fee: 11n }],
      ["memo", { memo: "1" }],
    ])("should change with the %s", (_, change) => {
      expect(toTransferKey({ ...params, ...change })).not.toEqual(key);
    });

    it("should hold no transfer field", () => {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe("startTransferAttempt", () => {
    it("should use the current time for a new transfer", () => {
      expect(startTransferAttempt(key)).toEqual({
        key,
        createdAt: nowInBigIntNanoSeconds(),
        isRetry: false,
      });
    });

    it("should reuse the timestamp of a saved attempt", () => {
      const { createdAt } = startTransferAttempt(key);
      vi.setSystemTime(Date.now() + 1_000);

      expect(startTransferAttempt(key)).toEqual({
        key,
        createdAt,
        isRetry: true,
      });
    });

    it("should reuse the timestamp of an attempt from another tab", () => {
      saveFromOtherTab(key, nowInBigIntNanoSeconds());

      expect(startTransferAttempt(key).isRetry).toBe(true);
    });

    it("should write only the item of the transfer", () => {
      const spy = vi.spyOn(Storage.prototype, "setItem");

      startTransferAttempt(key);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(itemKey(key), expect.any(String));
    });

    it("should use the current time at the end of the window", () => {
      startTransferAttempt(key);
      vi.setSystemTime(Date.now() + windowMillis);

      expect(startTransferAttempt(key)).toEqual({
        key,
        createdAt: nowInBigIntNanoSeconds(),
        isRetry: false,
      });
    });

    it.each([
      ["null", "null"],
      ["a negative number", "-1"],
      ["JSON", '{"key":1}'],
    ])("should ignore %s in local storage", (_, value) => {
      localStorage.setItem(itemKey(key), value);

      expect(startTransferAttempt(key).isRetry).toBe(false);
    });

    it("should work if local storage fails", () => {
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("storage");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("storage");
      });

      expect(startTransferAttempt(key).isRetry).toBe(false);
    });
  });

  describe("removeExpiredTransferAttempts", () => {
    it("should remove only the expired attempts", () => {
      const now = nowInBigIntNanoSeconds();
      saveFromOtherTab("expired", now - LEDGER_DEDUPLICATION_WINDOW_NANOS);
      saveFromOtherTab(key, now);

      removeExpiredTransferAttempts();

      expect(localStorage.getItem(itemKey("expired"))).toBeNull();
      expect(localStorage.getItem(itemKey(key))).toBe(now.toString());
    });

    it("should only remove items, so it cannot overwrite another tab", () => {
      saveFromOtherTab("expired", 1n);
      saveFromOtherTab(key, nowInBigIntNanoSeconds());
      const setSpy = vi.spyOn(Storage.prototype, "setItem");
      const removeSpy = vi.spyOn(Storage.prototype, "removeItem");

      removeExpiredTransferAttempts();

      expect(setSpy).not.toHaveBeenCalled();
      expect(removeSpy).toHaveBeenCalledTimes(1);
      expect(removeSpy).toHaveBeenCalledWith(itemKey("expired"));
    });

    it("should remove an invalid attempt", () => {
      localStorage.setItem(itemKey(key), "invalid");

      removeExpiredTransferAttempts();

      expect(localStorage.getItem(itemKey(key))).toBeNull();
    });

    it("should keep the other local storage items", () => {
      localStorage.setItem("other", "1");

      removeExpiredTransferAttempts();

      expect(localStorage.getItem("other")).toBe("1");
    });
  });

  describe("clearTransferAttempt", () => {
    it("should clear only the attempt of the key", () => {
      const attempt = startTransferAttempt(key);
      startTransferAttempt("other");
      clearTransferAttempt(attempt);

      expect(localStorage.getItem(itemKey(key))).toBeNull();
      expect(startTransferAttempt("other").isRetry).toBe(true);
    });

    it("should keep a newer attempt with the same key", () => {
      const attempt = startTransferAttempt(key);
      const createdAt = attempt.createdAt + 1n;
      saveFromOtherTab(key, createdAt);
      clearTransferAttempt(attempt);

      expect(startTransferAttempt(key)).toEqual({
        key,
        createdAt,
        isRetry: true,
      });
    });
  });
});
