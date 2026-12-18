import * as ledgerApi from "$lib/api/icrc-ledger.api";
import {
  CKBTC_LEDGER_CANISTER_ID,
  CKBTC_UNIVERSE_CANISTER_ID,
  CKTESTBTC_UNIVERSE_CANISTER_ID,
} from "$lib/constants/ckbtc-canister-ids.constants";
import { ckBTCTokenStore } from "$lib/derived/universes-tokens.derived";
import { toastsStore } from "$lib/gix";
import {
  getIcrcAccountIdentity,
  getIcrcTokenMetaData,
  loadAccounts,
  loadIcrcToken,
  syncAccounts,
  transferTokens,
} from "$lib/services/icrc-accounts.services";
import { icrcAccountsStore } from "$lib/stores/icrc-accounts.store";
import { icrcTransactionsStore } from "$lib/stores/icrc-transactions.store";
import {
  failedImportedTokenLedgerIdsStore,
  importedTokensStore,
} from "$lib/stores/imported-tokens.store";
import { outOfCyclesCanistersStore } from "$lib/stores/out-of-cycles-canisters.store";
import { tokensStore } from "$lib/stores/tokens.store";
import { mockIdentity, resetIdentity } from "$tests/mocks/auth.store.mock";
import {
  mockCkBTCMainAccount,
  mockCkBTCToken,
} from "$tests/mocks/ckbtc-accounts.mock";
import en from "$tests/mocks/i18n.mock";
import { mockSubAccountArray } from "$tests/mocks/icp-accounts.store.mock";
import { mockIcrcMainAccount } from "$tests/mocks/icrc-accounts.mock";
import { mockIcrcTransactionWithId } from "$tests/mocks/icrc-transactions.mock";
import { mockSnsMainAccount } from "$tests/mocks/sns-accounts.mock";
import { mockToken, principal } from "$tests/mocks/sns-projects.mock";
import { setSnsProjects } from "$tests/utils/sns.test-utils";
import {
  encodeIcrcAccount,
  IcrcTransferError,
} from "@icp-sdk/canisters/ledger/icrc";
import {
  AgentError,
  AnonymousIdentity,
  ErrorKindEnum,
  HttpFetchErrorCode,
  ReplicaRejectCode,
  requestIdOf,
  TransportError,
  UncertifiedRejectErrorCode,
} from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { tick } from "svelte";
import { get } from "svelte/store";

vi.mock("$lib/api/icrc-ledger.api");

describe("icrc-accounts-services", () => {
  const ledgerCanisterId = principal(0);
  const ledgerCanisterId2 = principal(2);
  const balanceE8s = 314000000n;
  const balanceE8s2 = 222000000n;

  beforeEach(() => {
    resetIdentity();

    vi.spyOn(ledgerApi, "queryIcrcToken").mockResolvedValue(mockToken);
    vi.spyOn(ledgerApi, "queryIcrcBalance").mockImplementation(
      async ({ canisterId }) => {
        if (canisterId.toText() === ledgerCanisterId.toText()) {
          return balanceE8s;
        }
        if (canisterId.toText() === ledgerCanisterId2.toText()) {
          return balanceE8s2;
        }
      }
    );
  });

  describe("getIcrcAccountIdentity", () => {
    it("returns identity", async () => {
      const identity = await getIcrcAccountIdentity(mockSnsMainAccount);
      expect(identity).toEqual(mockIdentity);
    });
  });

  describe("loadAccounts", () => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    it("should call queryIcrcBalance and load accounts in store", async () => {
      const spyQuery = vi
        .spyOn(ledgerApi, "queryIcrcBalance")
        .mockResolvedValue(mockCkBTCMainAccount.balanceUlps);

      await loadAccounts({ ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID });

      await tick();

      const store = get(icrcAccountsStore);

      expect(store[CKBTC_UNIVERSE_CANISTER_ID.toText()].accounts).toHaveLength(
        1
      );
      expect(store[CKBTC_UNIVERSE_CANISTER_ID.toText()].accounts[0]).toEqual(
        mockCkBTCMainAccount
      );
      expect(spyQuery).toBeCalled();
    });

    it("should use the strategy to set certified in api call and store", async () => {
      const spyQuery = vi
        .spyOn(ledgerApi, "queryIcrcBalance")
        .mockResolvedValue(mockCkBTCMainAccount.balanceUlps);

      await loadAccounts({
        ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
        strategy: "query",
      });

      expect(
        get(icrcAccountsStore)[CKBTC_UNIVERSE_CANISTER_ID.toText()].accounts
      ).toHaveLength(1);
      expect(
        get(icrcAccountsStore)[CKBTC_UNIVERSE_CANISTER_ID.toText()].certified
      ).toBe(false);
      expect(spyQuery).toBeCalledTimes(1);
      expect(spyQuery).toBeCalledWith({
        canisterId: CKBTC_LEDGER_CANISTER_ID,
        identity: mockIdentity,
        certified: false,
        account: {
          owner: mockIdentity.getPrincipal(),
        },
      });
    });

    it("should call error callback", async () => {
      const spyQuery = vi
        .spyOn(ledgerApi, "queryIcrcBalance")
        .mockRejectedValue(new Error());

      const spy = vi.fn();

      await loadAccounts({
        handleError: spy,
        ledgerCanisterId: CKBTC_UNIVERSE_CANISTER_ID,
      });

      expect(spy).toBeCalled();

      spyQuery.mockClear();
    });

    it("should call error callback if query fails strategy is query", async () => {
      vi.spyOn(ledgerApi, "queryIcrcBalance").mockImplementation(
        async ({ certified }) => {
          if (certified) {
            return mockCkBTCMainAccount.balanceUlps;
          }
          throw new Error();
        }
      );

      const spy = vi.fn();

      await loadAccounts({
        handleError: spy,
        ledgerCanisterId: CKBTC_UNIVERSE_CANISTER_ID,
        strategy: "query",
      });

      expect(spy).toBeCalled();
    });

    it("should not call error callback if query fails and update succeeds", async () => {
      vi.spyOn(ledgerApi, "queryIcrcBalance").mockImplementation(
        async ({ certified }) => {
          if (certified) {
            return mockCkBTCMainAccount.balanceUlps;
          }
          throw new Error();
        }
      );

      const spy = vi.fn();

      await loadAccounts({
        handleError: spy,
        ledgerCanisterId: CKBTC_UNIVERSE_CANISTER_ID,
      });

      expect(spy).not.toBeCalled();
    });

    it("should empty store if update call fails", async () => {
      icrcAccountsStore.set({
        accounts: {
          accounts: [mockCkBTCMainAccount],
          certified: true,
        },
        ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
      });

      icrcTransactionsStore.addTransactions({
        canisterId: CKBTC_UNIVERSE_CANISTER_ID,
        accountIdentifier: mockCkBTCMainAccount.identifier,
        transactions: [mockIcrcTransactionWithId],
        oldestTxId: undefined,
        completed: false,
        balance: 0n,
      });

      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(new Error());

      await loadAccounts({ ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID });

      const store = get(icrcAccountsStore);
      expect(store[CKBTC_UNIVERSE_CANISTER_ID.toText()]).toBeUndefined();

      const transactionsStore = get(icrcTransactionsStore);
      expect(
        transactionsStore[CKBTC_UNIVERSE_CANISTER_ID.toText()]
      ).toBeUndefined();
    });

    it("should remove only failed account from the store", async () => {
      vi.spyOn(ledgerApi, "queryIcrcBalance")
        .mockResolvedValueOnce(mockCkBTCMainAccount.balanceUlps)
        .mockRejectedValueOnce(new Error());
      icrcAccountsStore.set({
        accounts: {
          accounts: [mockCkBTCMainAccount],
          certified: true,
        },
        ledgerCanisterId: ledgerCanisterId,
      });
      icrcAccountsStore.set({
        accounts: {
          accounts: [mockCkBTCMainAccount],
          certified: false,
        },
        ledgerCanisterId: ledgerCanisterId2,
      });

      expect(get(icrcAccountsStore)).toEqual({
        [ledgerCanisterId.toText()]: {
          accounts: [mockCkBTCMainAccount],
          certified: true,
        },
        [ledgerCanisterId2.toText()]: {
          accounts: [mockCkBTCMainAccount],
          certified: false,
        },
      });

      await loadAccounts({ ledgerCanisterId });

      expect(get(icrcAccountsStore)).toEqual({
        [ledgerCanisterId2.toText()]: {
          accounts: [mockCkBTCMainAccount],
          certified: false,
        },
      });
    });

    it("should track canister if query call fails if outOfCyclesError", async () => {
      const errorCode = new UncertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "Canister out of Cycles",
        "IC0207",
        []
      );
      const error = new AgentError(errorCode, ErrorKindEnum.Unknown);

      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(error);

      expect(get(outOfCyclesCanistersStore)).toEqual([]);

      await loadAccounts({
        ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
        strategy: "query",
      });

      expect(get(outOfCyclesCanistersStore)).toEqual([
        CKBTC_LEDGER_CANISTER_ID.toString(),
      ]);
    });

    it("should track canister if update call fails if outOfCyclesError", async () => {
      const errorCode = new UncertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "Canister out of Cycles",
        "IC0207",
        []
      );
      const error = new AgentError(errorCode, ErrorKindEnum.Unknown);

      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(error);

      expect(get(outOfCyclesCanistersStore)).toEqual([]);

      await loadAccounts({
        ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
        strategy: "update",
      });

      expect(get(outOfCyclesCanistersStore)).toEqual([
        CKBTC_LEDGER_CANISTER_ID.toString(),
      ]);
    });

    it("should not track canister if query fails and update succeeds if outOfCyclesError", async () => {
      const errorCode = new UncertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "Canister out of Cycles",
        "IC0207",
        []
      );
      const error = new AgentError(errorCode, ErrorKindEnum.Unknown);

      vi.spyOn(ledgerApi, "queryIcrcBalance").mockImplementation(
        async ({ certified }) => {
          if (certified) {
            return mockCkBTCMainAccount.balanceUlps;
          }
          throw error;
        }
      );

      expect(get(outOfCyclesCanistersStore)).toEqual([]);

      await loadAccounts({
        ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
        strategy: "query_and_update",
      });

      expect(get(outOfCyclesCanistersStore)).toEqual([]);
    });

    it("should remove tracked failed canister if call works", async () => {
      outOfCyclesCanistersStore.add(CKBTC_UNIVERSE_CANISTER_ID.toString());

      expect(get(outOfCyclesCanistersStore)).toEqual([
        CKBTC_UNIVERSE_CANISTER_ID.toString(),
      ]);

      await loadAccounts({
        ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
      });

      expect(get(outOfCyclesCanistersStore)).toEqual([]);
    });

    it("displays a toast on error", async () => {
      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(
        new Error("test")
      );
      expect(ledgerApi.queryIcrcBalance).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([]);
      await loadAccounts({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcBalance).toBeCalledTimes(2);
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "An error occurred while loading the accounts.",
        },
      ]);
    });

    it("should not display a toast message if the canister is out-of-cycles", async () => {
      const errorCode = new UncertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "Canister out of Cycles",
        "IC0207",
        []
      );
      const error = new AgentError(errorCode, ErrorKindEnum.Unknown);
      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(error);
      expect(ledgerApi.queryIcrcBalance).not.toBeCalled();
      expect(get(toastsStore)).toEqual([]);

      await loadAccounts({ ledgerCanisterId });

      expect(ledgerApi.queryIcrcBalance).toBeCalledTimes(2);
      expect(get(toastsStore)).toEqual([]);
    });

    it("doesn't load imported token if in failed imported tokens store", async () => {
      importedTokensStore.set({
        importedTokens: [
          {
            ledgerCanisterId,
            indexCanisterId: undefined,
          },
        ],
        certified: true,
      });
      failedImportedTokenLedgerIdsStore.add(ledgerCanisterId.toText());
      expect(ledgerApi.queryIcrcBalance).not.toBeCalled();
      await loadAccounts({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcBalance).not.toBeCalled();
    });

    it("updates failed imported tokens store on error", async () => {
      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(new Error());
      importedTokensStore.set({
        importedTokens: [
          {
            ledgerCanisterId,
            indexCanisterId: undefined,
          },
        ],
        certified: true,
      });

      expect(ledgerApi.queryIcrcBalance).not.toBeCalled();
      expect(get(failedImportedTokenLedgerIdsStore)).toEqual([]);
      await loadAccounts({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcBalance).toBeCalledTimes(2);
      expect(get(failedImportedTokenLedgerIdsStore)).toEqual([
        ledgerCanisterId.toText(),
      ]);
    });

    it("don't display toast errors when imported token fails to load", async () => {
      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(
        new Error("test")
      );
      importedTokensStore.set({
        importedTokens: [
          {
            ledgerCanisterId,
            indexCanisterId: undefined,
          },
        ],
        certified: true,
      });
      expect(ledgerApi.queryIcrcBalance).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([]);
      await loadAccounts({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcBalance).toBeCalledTimes(2);
      expect(get(toastsStore)).toMatchObject([]);
    });
  });

  describe("syncAccounts", () => {
    it("should call ckBTC accounts and token and load them in store", async () => {
      const spyAccountsQuery = vi
        .spyOn(ledgerApi, "queryIcrcBalance")
        .mockResolvedValue(mockCkBTCMainAccount.balanceUlps);

      const spyTokenQuery = vi
        .spyOn(ledgerApi, "queryIcrcToken")
        .mockResolvedValue(mockCkBTCToken);

      await syncAccounts({
        ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
      });

      await tick();

      expect(spyAccountsQuery).toBeCalled();
      expect(spyTokenQuery).toBeCalled();

      const accountsStore = get(icrcAccountsStore);
      expect(
        accountsStore[CKBTC_UNIVERSE_CANISTER_ID.toText()].accounts
      ).toHaveLength(1);

      const tokenStore = get(ckBTCTokenStore);
      expect(tokenStore).toEqual({
        [CKBTC_UNIVERSE_CANISTER_ID.toText()]: {
          token: mockCkBTCToken,
          certified: true,
        },
        [CKTESTBTC_UNIVERSE_CANISTER_ID.toText()]: undefined,
      });
    });
  });

  describe("loadIcrcToken", () => {
    it("loads token from api into store", async () => {
      expect(get(tokensStore)[ledgerCanisterId.toText()]).toBeUndefined();

      await loadIcrcToken({ ledgerCanisterId });

      expect(get(tokensStore)[ledgerCanisterId.toText()]).toEqual({
        certified: true,
        token: mockToken,
      });
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledWith({
        certified: false,
        identity: mockIdentity,
        canisterId: ledgerCanisterId,
      });
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledWith({
        certified: true,
        identity: mockIdentity,
        canisterId: ledgerCanisterId,
      });
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(2);
    });

    it("loads token from api into store with query", async () => {
      expect(get(tokensStore)[ledgerCanisterId.toText()]).toBeUndefined();

      await loadIcrcToken({ ledgerCanisterId, certified: false });

      expect(get(tokensStore)[ledgerCanisterId.toText()]).toEqual({
        certified: false,
        token: mockToken,
      });
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledWith({
        certified: false,
        identity: mockIdentity,
        canisterId: ledgerCanisterId,
      });
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(1);
    });

    it("doesn't load token from api into store if requested certified false and already present", async () => {
      tokensStore.setToken({
        canisterId: ledgerCanisterId,
        token: mockToken,
        certified: false,
      });
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();

      await loadIcrcToken({ ledgerCanisterId, certified: false });

      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
    });

    it("doesn't load token from api into store if requested certified true and already store is loaded with certified data", async () => {
      tokensStore.setToken({
        canisterId: ledgerCanisterId,
        token: mockToken,
        certified: true,
      });
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();

      await loadIcrcToken({ ledgerCanisterId, certified: true });

      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
    });

    it("doesn't load token from api into store if requested certified false and already store is loaded with certified data", async () => {
      tokensStore.setToken({
        canisterId: ledgerCanisterId,
        token: mockToken,
        certified: true,
      });
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();

      await loadIcrcToken({ ledgerCanisterId, certified: false });

      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
    });

    it("loads token from api into store if requested certified true and store has certified false", async () => {
      tokensStore.setToken({
        canisterId: ledgerCanisterId,
        token: mockToken,
        certified: false,
      });
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();

      await loadIcrcToken({ ledgerCanisterId, certified: true });

      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(2);
      expect(get(tokensStore)[ledgerCanisterId.toText()]).toEqual({
        certified: true,
        token: mockToken,
      });
    });

    it("doesn't load token from api into store if sns token", async () => {
      const rootCanisterIdText = "aax3a-h4aaa-aaaaa-qaahq-cai";
      setSnsProjects([
        {
          rootCanisterId: Principal.fromText(rootCanisterIdText),
          ledgerCanisterId,
        },
      ]);
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();

      await loadIcrcToken({ ledgerCanisterId, certified: false });

      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
    });

    it("displays a toast on error", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockReturnValue(undefined);
      const error = new Error("test");
      vi.spyOn(ledgerApi, "queryIcrcToken").mockRejectedValue(error);
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([]);
      await loadIcrcToken({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcToken).toBeCalledTimes(2);
      expect(ledgerApi.queryIcrcToken).toBeCalledWith({
        certified: false,
        canisterId: ledgerCanisterId,
        identity: mockIdentity,
      });
      expect(ledgerApi.queryIcrcToken).toBeCalledWith({
        certified: true,
        canisterId: ledgerCanisterId,
        identity: mockIdentity,
      });
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "Sorry, there was an error loading the token metadata information.",
        },
      ]);
      expect(consoleSpy).toBeCalledWith(error);
    });

    it("displays no toast on uncertified error", async () => {
      vi.spyOn(ledgerApi, "queryIcrcToken").mockImplementation(
        async ({ certified }) => {
          if (!certified) {
            throw new Error("test");
          }
          return mockToken;
        }
      );
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
      expect(get(toastsStore)).toEqual([]);
      await loadIcrcToken({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcToken).toBeCalledTimes(2);
      expect(ledgerApi.queryIcrcToken).toBeCalledWith({
        certified: false,
        canisterId: ledgerCanisterId,
        identity: mockIdentity,
      });
      expect(ledgerApi.queryIcrcToken).toBeCalledWith({
        certified: true,
        canisterId: ledgerCanisterId,
        identity: mockIdentity,
      });
      expect(get(toastsStore)).toEqual([]);
    });

    it("displays a toast on uncertified error for query call", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockReturnValue(undefined);
      const error = new Error("test");
      vi.spyOn(ledgerApi, "queryIcrcToken").mockImplementation(
        async ({ certified }) => {
          if (!certified) {
            throw error;
          }
          return mockToken;
        }
      );
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
      expect(get(toastsStore)).toEqual([]);
      await loadIcrcToken({ ledgerCanisterId, certified: false });
      expect(ledgerApi.queryIcrcToken).toBeCalledTimes(1);
      expect(ledgerApi.queryIcrcToken).toBeCalledWith({
        certified: false,
        canisterId: ledgerCanisterId,
        identity: mockIdentity,
      });
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "Sorry, there was an error loading the token metadata information.",
        },
      ]);
      expect(consoleSpy).toBeCalledWith(error);
    });

    it("displays no toast on uncertified error", async () => {
      vi.spyOn(ledgerApi, "queryIcrcToken").mockImplementation(
        async ({ certified }) => {
          if (!certified) {
            throw new Error("test");
          }
          return mockToken;
        }
      );
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
      expect(get(toastsStore)).toEqual([]);
      await loadIcrcToken({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcToken).toBeCalledTimes(2);
      expect(get(toastsStore)).toEqual([]);
    });

    it("doesn't load imported token if in failed imported tokens store", async () => {
      importedTokensStore.set({
        importedTokens: [
          {
            ledgerCanisterId,
            indexCanisterId: undefined,
          },
        ],
        certified: true,
      });
      failedImportedTokenLedgerIdsStore.add(ledgerCanisterId.toText());
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
      await loadIcrcToken({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
    });

    it("updates failed imported tokens store on error", async () => {
      vi.spyOn(ledgerApi, "queryIcrcToken").mockRejectedValue(new Error());
      importedTokensStore.set({
        importedTokens: [
          {
            ledgerCanisterId,
            indexCanisterId: undefined,
          },
        ],
        certified: true,
      });

      expect(get(failedImportedTokenLedgerIdsStore)).toEqual([]);
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
      await loadIcrcToken({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcToken).toBeCalledTimes(2);
      expect(get(failedImportedTokenLedgerIdsStore)).toEqual([
        ledgerCanisterId.toText(),
      ]);
    });

    it("don't display toast errors when imported token fails to load", async () => {
      vi.spyOn(ledgerApi, "queryIcrcToken").mockRejectedValue(
        new Error("test")
      );
      importedTokensStore.set({
        importedTokens: [
          {
            ledgerCanisterId,
            indexCanisterId: undefined,
          },
        ],
        certified: true,
      });
      expect(ledgerApi.queryIcrcToken).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([]);
      await loadIcrcToken({ ledgerCanisterId });
      expect(ledgerApi.queryIcrcToken).toBeCalledTimes(2);
      expect(get(toastsStore)).toMatchObject([]);
    });
  });

  describe("transferTokens", () => {
    const amountE8s = 1_000_000_000n;
    const fee = 10_000n;
    const destinationAccount = {
      owner: principal(2),
    };
    const duplicateError = new IcrcTransferError({
      errorType: { Duplicate: { duplicate_of: 10n } },
      msg: "test",
    });

    beforeEach(() => {
      localStorage.clear();
    });

    it("calls icrcTransfer from icrc ledger api", async () => {
      await transferTokens({
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      });
      expect(ledgerApi.icrcTransfer).toHaveBeenCalledTimes(1);
      expect(ledgerApi.icrcTransfer).toHaveBeenCalledWith({
        identity: mockIdentity,
        createdAt: expect.any(BigInt),
        amount: amountE8s,
        fee,
        canisterId: ledgerCanisterId,
        to: destinationAccount,
      });
    });
    it("calls transfers from subaccount", async () => {
      await transferTokens({
        source: {
          ...mockIcrcMainAccount,
          type: "subAccount",
          subAccount: mockSubAccountArray,
        },
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      });
      expect(ledgerApi.icrcTransfer).toHaveBeenCalledTimes(1);
      expect(ledgerApi.icrcTransfer).toHaveBeenCalledWith({
        identity: mockIdentity,
        createdAt: expect.any(BigInt),
        amount: amountE8s,
        fee,
        canisterId: ledgerCanisterId,
        to: destinationAccount,
        fromSubAccount: mockSubAccountArray,
      });
    });
    it("shows the fee error when the fee is missing", async () => {
      expect(get(toastsStore)).toEqual([]);

      await transferTokens({
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        // The service guards against a fee that is nullish at runtime.
        fee: undefined as unknown as bigint,
        ledgerCanisterId,
      });

      expect(ledgerApi.icrcTransfer).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "Sorry, there was an error loading the transaction fee.",
        },
      ]);
    });

    it("should load balance after transfer", async () => {
      const initialAccount = {
        ...mockIcrcMainAccount,
        balanceUlps: balanceE8s + amountE8s,
      };
      icrcAccountsStore.set({
        ledgerCanisterId,
        accounts: {
          accounts: [initialAccount],
          certified: true,
        },
      });
      await transferTokens({
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      });
      const finalAccount =
        get(icrcAccountsStore)[ledgerCanisterId.toText()]?.accounts[0];
      expect(finalAccount.balanceUlps).toEqual(balanceE8s);
    });

    it("should warn and reload accounts if the transfer outcome is unknown", async () => {
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(ledgerApi, "icrcTransfer").mockRejectedValue(
        TransportError.fromCode(new HttpFetchErrorCode(new Error("fetch")))
      );

      const result = await transferTokens({
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      });

      expect(result).toEqual({ blockIndex: undefined, unknownOutcome: true });
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: en.error.transaction_unknown_outcome,
        },
      ]);
      expect(ledgerApi.queryIcrcBalance).toHaveBeenCalledWith(
        expect.objectContaining({ certified: true })
      );
      expect(ledgerApi.queryIcrcBalance).not.toHaveBeenCalledWith(
        expect.objectContaining({ certified: false })
      );
    });

    describe("when the user repeats a transfer with an unknown outcome", () => {
      const params = {
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      };
      const createdAtOfCall = (index: number): bigint | undefined =>
        vi.mocked(ledgerApi.icrcTransfer).mock.calls[index][0].createdAt;

      beforeEach(async () => {
        vi.useFakeTimers({ now: 1_000_000_000_000, toFake: ["Date"] });
        vi.spyOn(console, "error").mockReturnValue();
        vi.spyOn(ledgerApi, "icrcTransfer")
          .mockResolvedValue(1n)
          .mockRejectedValueOnce(
            TransportError.fromCode(new HttpFetchErrorCode(new Error("fetch")))
          );
        await transferTokens(params);
        vi.setSystemTime(Date.now() + 1_000);
        toastsStore.reset();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("should reuse the timestamp", async () => {
        await transferTokens(params);

        expect(createdAtOfCall(1)).toEqual(createdAtOfCall(0));
      });

      it("should reuse the timestamp for an equivalent destination", async () => {
        const destination = encodeIcrcAccount({
          ...destinationAccount,
          subaccount: new Uint8Array(32).fill(1, 31),
        });
        const subaccountParams = { ...params, destinationAddress: destination };
        vi.mocked(ledgerApi.icrcTransfer).mockClear();
        vi.mocked(ledgerApi.icrcTransfer).mockRejectedValueOnce(
          TransportError.fromCode(new HttpFetchErrorCode(new Error("fetch")))
        );
        await transferTokens(subaccountParams);
        vi.setSystemTime(Date.now() + 1_000);
        await transferTokens({
          ...subaccountParams,
          destinationAddress: destination.replace(/\.1$/, ".01"),
        });

        expect(createdAtOfCall(1)).toEqual(createdAtOfCall(0));
      });

      it("should use a new timestamp after the retry succeeds", async () => {
        await transferTokens(params);
        await transferTokens(params);

        expect(createdAtOfCall(2)).not.toEqual(createdAtOfCall(0));
      });

      it("should use a new timestamp after a TooOld error", async () => {
        vi.mocked(ledgerApi.icrcTransfer).mockRejectedValueOnce(
          new IcrcTransferError({ errorType: { TooOld: null }, msg: "test" })
        );
        await transferTokens(params);
        await transferTokens(params);

        expect(createdAtOfCall(2)).not.toEqual(createdAtOfCall(0));
      });

      it("should report a duplicate as already sent", async () => {
        vi.mocked(ledgerApi.icrcTransfer).mockRejectedValueOnce(duplicateError);
        vi.mocked(ledgerApi.queryIcrcBalance).mockClear();

        const result = await transferTokens(params);

        expect(result).toEqual({ blockIndex: 10n, alreadySent: true });
        expect(get(toastsStore)).toEqual([]);
        expect(ledgerApi.queryIcrcBalance).toHaveBeenCalled();
      });

      it("should use a new timestamp after a duplicate", async () => {
        vi.mocked(ledgerApi.icrcTransfer).mockRejectedValueOnce(duplicateError);
        await transferTokens(params);
        await transferTokens(params);

        expect(createdAtOfCall(2)).not.toEqual(createdAtOfCall(0));
      });
    });

    it("should use a new timestamp after the user corrects a clock that is ahead", async () => {
      const now = 1_000_000_000_000;
      vi.useFakeTimers({ now: now + 3_600_000, toFake: ["Date"] });
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(ledgerApi, "icrcTransfer")
        .mockResolvedValue(1n)
        .mockRejectedValueOnce(
          new IcrcTransferError({
            errorType: { CreatedInFuture: { ledger_time: 0n } },
            msg: "test",
          })
        );
      const params = {
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      };

      await transferTokens(params);
      vi.setSystemTime(now);
      await transferTokens(params);
      vi.useRealTimers();

      expect(
        vi.mocked(ledgerApi.icrcTransfer).mock.calls[1][0].createdAt
      ).toEqual(BigInt(now) * 1_000_000n);
    });

    it("should keep the timestamp after a rejected first attempt", async () => {
      vi.useFakeTimers({ now: 1_000_000_000_000, toFake: ["Date"] });
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(ledgerApi, "icrcTransfer")
        .mockResolvedValue(1n)
        .mockRejectedValueOnce(
          new IcrcTransferError({
            errorType: { TemporarilyUnavailable: null },
            msg: "test",
          })
        );
      const params = {
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      };

      await transferTokens(params);
      vi.setSystemTime(Date.now() + 1_000);
      await transferTokens(params);
      vi.useRealTimers();

      const [[first], [second]] = vi.mocked(ledgerApi.icrcTransfer).mock.calls;
      expect(second.createdAt).toEqual(first.createdAt);
    });

    it("should report a duplicate of a first attempt as already sent", async () => {
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(ledgerApi, "icrcTransfer").mockRejectedValue(duplicateError);

      const result = await transferTokens({
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      });

      expect(result).toEqual({ blockIndex: 10n, alreadySent: true });
      expect(get(toastsStore)).toEqual([]);
    });

    it("should keep the cached data if the reload after an unknown outcome fails", async () => {
      vi.spyOn(console, "error").mockReturnValue();
      importedTokensStore.set({
        importedTokens: [{ ledgerCanisterId, indexCanisterId: undefined }],
        certified: true,
      });
      const cachedAccounts = {
        accounts: [mockIcrcMainAccount],
        certified: true,
      };
      icrcAccountsStore.set({ ledgerCanisterId, accounts: cachedAccounts });
      const unknownOutcomeError = TransportError.fromCode(
        new HttpFetchErrorCode(new Error("fetch"))
      );
      vi.spyOn(ledgerApi, "icrcTransfer").mockRejectedValue(
        unknownOutcomeError
      );
      vi.spyOn(ledgerApi, "queryIcrcBalance").mockRejectedValue(
        unknownOutcomeError
      );

      await transferTokens({
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      });

      expect(get(icrcAccountsStore)[ledgerCanisterId.toText()]).toEqual(
        cachedAccounts
      );
      expect(get(failedImportedTokenLedgerIdsStore)).toEqual([]);
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: en.error.transaction_unknown_outcome,
        },
        {
          level: "error",
          text: en.error.accounts_load,
        },
      ]);
    });

    it("should not reload accounts after a definite failure", async () => {
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(ledgerApi, "icrcTransfer").mockRejectedValue(new Error("test"));

      await transferTokens({
        source: mockIcrcMainAccount,
        amountUlps: amountE8s,
        destinationAddress: encodeIcrcAccount(destinationAccount),
        fee,
        ledgerCanisterId,
      });

      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: en.error.transaction_error,
        },
      ]);
      expect(ledgerApi.queryIcrcBalance).not.toHaveBeenCalled();
    });
  });

  describe("getIcrcTokenMetaData", () => {
    it("calls queryIcrcToken from icrc ledger api", async () => {
      const result = await getIcrcTokenMetaData({
        ledgerCanisterId,
      });
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(1);
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledWith({
        identity: expect.any(AnonymousIdentity),
        certified: false,
        canisterId: ledgerCanisterId,
      });
      expect(result).toEqual(mockToken);
    });

    it("does not send the user principal to the ledger canister", async () => {
      // The ledger canister ID is unverified user input, so the call must not
      // carry the user principal.
      await getIcrcTokenMetaData({
        ledgerCanisterId,
      });

      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(1);
      const { identity } = vi.mocked(ledgerApi.queryIcrcToken).mock.calls[0][0];
      expect(identity.getPrincipal().isAnonymous()).toEqual(true);
      expect(identity.getPrincipal().toText()).not.toEqual(
        mockIdentity.getPrincipal().toText()
      );
    });

    it("throws an error", async () => {
      const testError = new Error("test");
      vi.spyOn(ledgerApi, "queryIcrcToken").mockRejectedValue(testError);

      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(0);

      const call = () =>
        getIcrcTokenMetaData({
          ledgerCanisterId,
        });

      await expect(call).rejects.toThrow(testError);
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(1);
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledWith({
        identity: expect.any(AnonymousIdentity),
        certified: false,
        canisterId: ledgerCanisterId,
      });
    });
  });
});
