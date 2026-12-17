import { LEDGER_DEDUPLICATION_WINDOW_NANOS } from "$lib/constants/accounts.constants";
import { StoreLocalStorageKey } from "$lib/constants/stores.constants";
import { nowInBigIntNanoSeconds } from "$lib/utils/date.utils";
import {
  clearTransferAttempt,
  hasTransferAttempt,
  removeExpiredTransferAttempts,
  resumeTransferAttempt,
  startTransferAttempt,
  toTransferKey,
} from "$lib/utils/transfer-attempts.utils";
import type { Mock } from "vitest";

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

  let request: Mock;
  const setLocks = (locks: { request: Mock } | undefined) =>
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000_000_000, toFake: ["Date"] });
    localStorage.clear();
    request = vi.fn(async (_name: string, update: () => unknown) => update());
    setLocks({ request });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (navigator as { locks?: unknown }).locks;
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
    it("should use the current time for a new transfer", async () => {
      expect(await startTransferAttempt(key)).toEqual({
        key,
        createdAt: nowInBigIntNanoSeconds(),
        isRetry: false,
      });
    });

    it("should reuse the timestamp of a saved attempt", async () => {
      const { createdAt } = await startTransferAttempt(key);
      vi.setSystemTime(Date.now() + 1_000);

      expect(await startTransferAttempt(key)).toEqual({
        key,
        createdAt,
        isRetry: true,
      });
    });

    it("should reuse the timestamp of an attempt from another tab", async () => {
      saveFromOtherTab(key, nowInBigIntNanoSeconds());

      expect((await startTransferAttempt(key)).isRetry).toBe(true);
    });

    it("should write only the item of the transfer", async () => {
      const spy = vi.spyOn(Storage.prototype, "setItem");

      await startTransferAttempt(key);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(itemKey(key), expect.any(String));
    });

    it("should use the current time at the end of the window", async () => {
      await startTransferAttempt(key);
      vi.setSystemTime(Date.now() + windowMillis);

      expect(await startTransferAttempt(key)).toEqual({
        key,
        createdAt: nowInBigIntNanoSeconds(),
        isRetry: false,
      });
    });

    it.each([
      ["null", "null"],
      ["a negative number", "-1"],
      ["JSON", '{"key":1}'],
    ])("should ignore %s in local storage", async (_, value) => {
      localStorage.setItem(itemKey(key), value);

      expect((await startTransferAttempt(key)).isRetry).toBe(false);
    });

    it("should work if local storage fails", async () => {
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("storage");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("storage");
      });

      expect((await startTransferAttempt(key)).isRetry).toBe(false);
    });
  });

  describe("removeExpiredTransferAttempts", () => {
    it("should remove only the expired attempts", async () => {
      const now = nowInBigIntNanoSeconds();
      saveFromOtherTab("expired", now - LEDGER_DEDUPLICATION_WINDOW_NANOS);
      saveFromOtherTab(key, now);

      await removeExpiredTransferAttempts();

      expect(localStorage.getItem(itemKey("expired"))).toBeNull();
      expect(localStorage.getItem(itemKey(key))).toBe(now.toString());
    });

    it("should only remove items, so it cannot overwrite another tab", async () => {
      saveFromOtherTab("expired", 1n);
      saveFromOtherTab(key, nowInBigIntNanoSeconds());
      const setSpy = vi.spyOn(Storage.prototype, "setItem");
      const removeSpy = vi.spyOn(Storage.prototype, "removeItem");

      await removeExpiredTransferAttempts();

      expect(setSpy).not.toHaveBeenCalled();
      expect(removeSpy).toHaveBeenCalledTimes(1);
      expect(removeSpy).toHaveBeenCalledWith(itemKey("expired"));
    });

    it("should remove an invalid attempt", async () => {
      localStorage.setItem(itemKey(key), "invalid");

      await removeExpiredTransferAttempts();

      expect(localStorage.getItem(itemKey(key))).toBeNull();
    });

    it("should keep the other local storage items", async () => {
      localStorage.setItem("other", "1");

      await removeExpiredTransferAttempts();

      expect(localStorage.getItem("other")).toBe("1");
    });
  });

  describe("resumeTransferAttempt", () => {
    it("should return the saved attempt", async () => {
      const { createdAt } = await startTransferAttempt(key);

      expect(await resumeTransferAttempt(key)).toEqual({
        key,
        createdAt,
        isRetry: true,
      });
    });

    it("should save nothing if there is no attempt", async () => {
      expect(await resumeTransferAttempt(key)).toBeUndefined();
      expect(localStorage.getItem(itemKey(key))).toBeNull();
    });

    it("should ignore an expired attempt", async () => {
      await startTransferAttempt(key);
      vi.setSystemTime(Date.now() + windowMillis);

      expect(await resumeTransferAttempt(key)).toBeUndefined();
    });

    it("should read the attempt in the lock of all tabs", async () => {
      await resumeTransferAttempt(key);

      expect(request).toBeCalledWith(
        StoreLocalStorageKey.TransferAttempts,
        expect.any(Function)
      );
    });
  });

  describe("hasTransferAttempt", () => {
    it("should be true only for a saved attempt in the window", async () => {
      expect(hasTransferAttempt(key)).toBe(false);

      await startTransferAttempt(key);
      expect(hasTransferAttempt(key)).toBe(true);
      expect(hasTransferAttempt("other")).toBe(false);

      vi.setSystemTime(Date.now() + windowMillis);
      expect(hasTransferAttempt(key)).toBe(false);
    });
  });

  describe("clearTransferAttempt", () => {
    it("should clear only the attempt of the key", async () => {
      const attempt = await startTransferAttempt(key);
      await startTransferAttempt("other");
      await clearTransferAttempt(attempt);

      expect(localStorage.getItem(itemKey(key))).toBeNull();
      expect((await startTransferAttempt("other")).isRetry).toBe(true);
    });

    it("should keep a newer attempt with the same key", async () => {
      const attempt = await startTransferAttempt(key);
      const createdAt = attempt.createdAt + 1n;
      saveFromOtherTab(key, createdAt);
      await clearTransferAttempt(attempt);

      expect(await startTransferAttempt(key)).toEqual({
        key,
        createdAt,
        isRetry: true,
      });
    });
  });

  describe("with the Web Locks API", () => {
    it("should change the attempts only with the lock of all tabs", async () => {
      const attempt = await startTransferAttempt(key);
      await clearTransferAttempt(attempt);
      await removeExpiredTransferAttempts();

      expect(request).toHaveBeenCalledTimes(3);
      for (const [name] of request.mock.calls) {
        expect(name).toBe(StoreLocalStorageKey.TransferAttempts);
      }
    });

    it("should read and write the attempt in the lock", async () => {
      let lockedItem: string | null | undefined;
      request.mockImplementation(async (_name, update: () => unknown) => {
        const result = update();
        lockedItem = localStorage.getItem(itemKey(key));
        return result;
      });

      const { createdAt } = await startTransferAttempt(key);

      expect(lockedItem).toBe(createdAt.toString());
    });
  });

  describe.each([
    ["without the Web Locks API", () => setLocks(undefined)],
    [
      "if the lock fails",
      () => {
        vi.spyOn(console, "error").mockReturnValue();
        request.mockRejectedValue(new Error("lock"));
      },
    ],
  ])("%s", (_, removeLock) => {
    beforeEach(() => {
      removeLock();
    });

    it("should still save the attempt", async () => {
      const { createdAt, isRetry } = await startTransferAttempt(key);

      expect(isRetry).toBe(false);
      expect(localStorage.getItem(itemKey(key))).toBe(createdAt.toString());
    });

    it("should still clear the attempt", async () => {
      await clearTransferAttempt(await startTransferAttempt(key));

      expect(localStorage.getItem(itemKey(key))).toBeNull();
    });

    it("should not remove the expired attempts", async () => {
      saveFromOtherTab("expired", 1n);

      await removeExpiredTransferAttempts();

      expect(localStorage.getItem(itemKey("expired"))).toBe("1");
    });
  });
});
