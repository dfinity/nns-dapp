import IcrcWalletTransactionsList from "$lib/components/accounts/IcrcWalletTransactionsList.svelte";
import {
  CKBTC_LEDGER_CANISTER_ID,
  CKBTC_UNIVERSE_CANISTER_ID,
} from "$lib/constants/ckbtc-canister-ids.constants";
import * as services from "$lib/services/icrc-transactions.services";
import { icrcTransactionsStore } from "$lib/stores/icrc-transactions.store";
import type {
  IcrcTransactionData,
  UiTransaction,
} from "$lib/types/transaction";
import { mockCkBTCAdditionalCanisters } from "$tests/mocks/canisters.mock";
import {
  mockCkBTCMainAccount,
  mockCkBTCToken,
} from "$tests/mocks/ckbtc-accounts.mock";
import {
  createIcrcTransactionWithId,
  mockIcrcTransactionWithId,
  mockIcrcTransactionWithIdToSelf,
  mockIcrcTransactionsStoreSubscribe,
} from "$tests/mocks/icrc-transactions.mock";
import { UiTransactionsListPo } from "$tests/page-objects/UiTransactionsList.page-object";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import {
  advanceTime,
  runResolvedPromises,
} from "$tests/utils/timers.test-utils";
import { TokenAmount } from "@dfinity/utils";
import { render } from "@testing-library/svelte";
import { get } from "svelte/store";

vi.mock("$lib/services/icrc-transactions.services", () => {
  return {
    loadIcrcAccountNextTransactions: vi.fn().mockResolvedValue(undefined),
    loadIcrcAccountTransactions: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("$lib/services/worker-transactions.services", () => ({
  initTransactionsWorker: vi.fn(() =>
    Promise.resolve({
      startTransactionsTimer: () => {
        // Do nothing
      },
      stopTransactionsTimer: () => {
        // Do nothing
      },
    })
  ),
}));

const fakeHeadline = "Fake transaction";
const fakeUiTransaction: UiTransaction = {
  domKey: "1",
  isIncoming: false,
  isPending: false,
  headline: fakeHeadline,
  otherParty: "123",
  tokenAmount: TokenAmount.fromE8s({
    amount: 100_000_000n,
    token: mockCkBTCToken,
  }),
  timestamp: new Date(),
};

describe("IcrcWalletTransactionList", () => {
  const renderComponent = (
    mapTransactions?: (
      txs: IcrcTransactionData[]
    ) => UiTransaction[] | undefined
  ) => {
    const { container, component, rerender } = render(
      IcrcWalletTransactionsList,
      {
        props: {
          account: mockCkBTCMainAccount,
          ledgerCanisterId: CKBTC_LEDGER_CANISTER_ID,
          indexCanisterId: mockCkBTCAdditionalCanisters.indexCanisterId,
          token: mockCkBTCToken,
          mapTransactions,
        },
      }
    );
    return {
      po: UiTransactionsListPo.under(new JestPageObjectElement(container)),
      reload: component.reloadTransactions,
      rerender,
    };
  };

  beforeEach(() => {
    vi.useFakeTimers().setSystemTime(new Date());
  });

  it("should call service to load transactions", () => {
    const spy = vi.spyOn(services, "loadIcrcAccountNextTransactions");

    renderComponent();

    expect(spy).toBeCalled();
  });

  it("should call service to load transactions on imperative function call", async () => {
    const spy = vi.spyOn(services, "loadIcrcAccountNextTransactions");
    const spyReload = vi.spyOn(services, "loadIcrcAccountTransactions");

    let resolveLoadNext;
    spy.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveLoadNext = resolve;
        })
    );

    const { po, reload } = renderComponent();

    await runResolvedPromises();
    expect(await po.getSkeletonCardPo().isPresent()).toBe(true);
    resolveLoadNext(true);
    await runResolvedPromises();
    await po.getSkeletonCardPo().waitForAbsent();

    expect(spy).toBeCalledTimes(1);
    expect(spyReload).toBeCalledTimes(0);

    reload();

    await advanceTime(5000);

    expect(spy).toBeCalledTimes(1);
    expect(spyReload).toBeCalledTimes(1);
  });

  describe("when the reload fails", () => {
    const cachedTransactions = {
      transactions: [mockIcrcTransactionWithId],
      completed: false,
      oldestTxId: 0n,
    };

    beforeEach(() => {
      icrcTransactionsStore.reset();
      icrcTransactionsStore.mergeAccount({
        canisterId: CKBTC_LEDGER_CANISTER_ID,
        accountIdentifier: mockCkBTCMainAccount.identifier,
        data: cachedTransactions,
      });
    });

    const reloadWith = async ({
      loaded,
      onReset,
    }: {
      loaded: boolean;
      onReset?: () => void;
    }) => {
      vi.spyOn(services, "loadIcrcAccountNextTransactions").mockResolvedValue(
        true
      );
      const spyReload = vi
        .spyOn(services, "loadIcrcAccountTransactions")
        .mockResolvedValue(loaded);
      // No rows, so the list does not start transitions that jsdom lacks.
      const { reload } = renderComponent(() => []);
      await runResolvedPromises();

      reload();
      onReset?.();
      await advanceTime(5000);

      expect(spyReload).toBeCalledTimes(1);

      return get(icrcTransactionsStore)[CKBTC_LEDGER_CANISTER_ID.toText()]?.[
        mockCkBTCMainAccount.identifier
      ];
    };

    it("should keep the cached transactions", async () => {
      expect(await reloadWith({ loaded: false })).toEqual(cachedTransactions);
    });

    it("should keep the transactions from the observer", async () => {
      const observedTransaction = createIcrcTransactionWithId({ id: 20n });

      expect(
        await reloadWith({
          loaded: false,
          onReset: () =>
            icrcTransactionsStore.addTransactions({
              canisterId: CKBTC_LEDGER_CANISTER_ID,
              accountIdentifier: mockCkBTCMainAccount.identifier,
              transactions: [observedTransaction],
              oldestTxId: 20n,
              completed: false,
              balance: 0n,
            }),
        })
      ).toEqual({
        transactions: [observedTransaction, mockIcrcTransactionWithId],
        oldestTxId: 0n,
        completed: false,
      });
    });

    it("should restore the cached transactions under the wallet of the reload", async () => {
      const otherAccount = {
        ...mockCkBTCMainAccount,
        identifier: "other-account",
      };
      vi.spyOn(services, "loadIcrcAccountNextTransactions").mockResolvedValue(
        true
      );
      vi.spyOn(services, "loadIcrcAccountTransactions").mockResolvedValue(
        false
      );
      const { reload, rerender } = renderComponent(() => []);
      await runResolvedPromises();

      reload();
      await rerender({ account: otherAccount });
      await advanceTime(5000);

      const store = get(icrcTransactionsStore)[
        CKBTC_LEDGER_CANISTER_ID.toText()
      ];
      expect(store?.[mockCkBTCMainAccount.identifier]).toEqual(
        cachedTransactions
      );
      expect(store?.[otherAccount.identifier]).toBeUndefined();
    });

    it("should not restore the cached transactions after a successful reload", async () => {
      expect(await reloadWith({ loaded: true })).toBeUndefined();
    });
  });

  it("should render transactions from store", async () => {
    const store = {
      [CKBTC_UNIVERSE_CANISTER_ID.toText()]: {
        [mockCkBTCMainAccount.identifier]: {
          transactions: [mockIcrcTransactionWithId],
          completed: false,
          oldestTxId: 0n,
        },
      },
    };

    vi.spyOn(icrcTransactionsStore, "subscribe").mockImplementation(
      mockIcrcTransactionsStoreSubscribe(store)
    );

    const { po } = renderComponent();

    expect(await po.getTransactionCardPos()).toHaveLength(1);
  });

  it("should render to-self transactions from store as duplicate", async () => {
    const store = {
      [CKBTC_UNIVERSE_CANISTER_ID.toText()]: {
        [mockCkBTCMainAccount.identifier]: {
          transactions: [mockIcrcTransactionWithIdToSelf],
          completed: false,
          oldestTxId: 0n,
        },
      },
    };

    vi.spyOn(icrcTransactionsStore, "subscribe").mockImplementation(
      mockIcrcTransactionsStoreSubscribe(store)
    );

    const { po } = renderComponent();

    expect(await po.getTransactionCardPos()).toHaveLength(2);
  });

  it("should use custom mapTransactions", async () => {
    const store = {
      [CKBTC_UNIVERSE_CANISTER_ID.toText()]: {
        [mockCkBTCMainAccount.identifier]: {
          transactions: [mockIcrcTransactionWithId],
          completed: false,
          oldestTxId: 0n,
        },
      },
    };

    vi.spyOn(icrcTransactionsStore, "subscribe").mockImplementation(
      mockIcrcTransactionsStoreSubscribe(store)
    );

    // Ignores actual transacitons and returns 3 fake transactions.
    const mapTransactions = (_: IcrcTransactionData[]): UiTransaction[] => [
      fakeUiTransaction,
      {
        ...fakeUiTransaction,
        domKey: "2",
      },
      {
        ...fakeUiTransaction,
        domKey: "3",
      },
    ];

    const { po } = renderComponent(mapTransactions);

    const cards = await po.getTransactionCardPos();

    expect(cards).toHaveLength(3);
    expect(await cards[0].getHeadline()).toBe(fakeHeadline);
    expect(await cards[1].getHeadline()).toBe(fakeHeadline);
    expect(await cards[2].getHeadline()).toBe(fakeHeadline);
  });

  it("should display skeletons until transaction are loaded even with additional mapped transaction", async () => {
    const spyLoadNext = vi.spyOn(services, "loadIcrcAccountNextTransactions");

    let resolveLoadNext;
    spyLoadNext.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveLoadNext = resolve;
        })
    );

    const store = {
      [CKBTC_UNIVERSE_CANISTER_ID.toText()]: {
        [mockCkBTCMainAccount.identifier]: {
          transactions: [],
          completed: false,
          oldestTxId: 0n,
        },
      },
    };

    vi.spyOn(icrcTransactionsStore, "subscribe").mockImplementation(
      mockIcrcTransactionsStoreSubscribe(store)
    );

    // Ignores actual transacitons and return a fake transactions.
    const mapTransactions = (_: IcrcTransactionData[]): UiTransaction[] => [
      fakeUiTransaction,
    ];

    const { po } = renderComponent(mapTransactions);

    // The fake transactions is not yet displayed while transactions are still
    // loading.
    expect(await po.getSkeletonCardPo().isPresent()).toBe(true);
    expect(await po.getTransactionCardPos()).toHaveLength(0);

    resolveLoadNext(true);
    await runResolvedPromises();

    expect(await po.getSkeletonCardPo().isPresent()).toBe(false);
    const cards = await po.getTransactionCardPos();
    expect(cards).toHaveLength(1);
    expect(await cards[0].getHeadline()).toBe(fakeHeadline);
  });
});
