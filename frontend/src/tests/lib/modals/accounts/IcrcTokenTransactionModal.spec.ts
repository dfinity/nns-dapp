import * as ledgerApi from "$lib/api/icrc-ledger.api";
import { AppPath } from "$lib/constants/routes.constants";
import { toastsStore } from "$lib/gix";
import IcrcTokenTransactionModal from "$lib/modals/accounts/IcrcTokenTransactionModal.svelte";
import * as icrcAccountsServices from "$lib/services/icrc-accounts.services";
import { icrcAccountsStore } from "$lib/stores/icrc-accounts.store";
import { page } from "$mocks/$app/stores";
import {
  mockIdentity,
  mockPrincipal,
  resetIdentity,
} from "$tests/mocks/auth.store.mock";
import { mockCkETHToken } from "$tests/mocks/cketh-accounts.mock";
import en from "$tests/mocks/i18n.mock";
import { mockIcrcMainAccount } from "$tests/mocks/icrc-accounts.mock";
import { renderModal } from "$tests/mocks/modal.mock";
import { principal } from "$tests/mocks/sns-projects.mock";
import { IcrcTokenTransactionModalPo } from "$tests/page-objects/IcrcTokenTransactionModal.page-object";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import { runResolvedPromises } from "$tests/utils/timers.test-utils";
import { nonNullish, TokenAmountV2 } from "@dfinity/utils";
import { encodeIcrcAccount } from "@icp-sdk/canisters/ledger/icrc";
import { HttpFetchErrorCode, TransportError } from "@icp-sdk/core/agent";
import { get } from "svelte/store";

vi.mock("$lib/api/icrc-ledger.api");

describe("IcrcTokenTransactionModal", () => {
  const ledgerCanisterId = mockPrincipal;
  const token = mockCkETHToken;
  const transactionFee = TokenAmountV2.fromUlps({
    amount: token.fee,
    token,
  });
  const mintingAccount = { owner: principal(99) };
  const mintingAccountAddress = encodeIcrcAccount(mintingAccount);

  beforeEach(() => {
    resetIdentity();
    page.mock({
      data: { universe: ledgerCanisterId.toText() },
      routeId: AppPath.Accounts,
    });
    vi.spyOn(ledgerApi, "icrcTransfer").mockResolvedValue(1234n);
    vi.spyOn(ledgerApi, "queryIcrcMintingAccount").mockResolvedValue(undefined);
    vi.spyOn(ledgerApi, "queryIcrcToken").mockResolvedValue(token);
  });

  const setupAccount = () => {
    icrcAccountsStore.set({
      ledgerCanisterId,
      accounts: {
        accounts: [{ ...mockIcrcMainAccount, balanceUlps: 1000n * 10n ** 18n }],
        certified: true,
      },
    });
  };

  const renderModalComponent = async ({
    reloadSourceAccount,
    nnsClose,
  }: {
    reloadSourceAccount?: () => void;
    nnsClose?: () => void;
  } = {}) => {
    const { container } = await renderModal({
      component: IcrcTokenTransactionModal,
      props: {
        ledgerCanisterId,
        universeId: ledgerCanisterId,
        token,
        transactionFee,
        reloadSourceAccount,
      },
      events: { ...(nonNullish(nnsClose) && { nnsClose }) },
    });

    await runResolvedPromises();

    return IcrcTokenTransactionModalPo.under(
      new JestPageObjectElement(container)
    );
  };

  it("should disable continue until minting account is loaded", async () => {
    setupAccount();
    let resolveMintingAccount: (value: undefined) => void;
    vi.spyOn(ledgerApi, "queryIcrcMintingAccount").mockReturnValue(
      new Promise((resolve) => {
        resolveMintingAccount = () => resolve(undefined);
      })
    );

    const { container } = await renderModal({
      component: IcrcTokenTransactionModal,
      props: {
        ledgerCanisterId,
        universeId: ledgerCanisterId,
        token,
        transactionFee,
      },
    });

    const po = IcrcTokenTransactionModalPo.under(
      new JestPageObjectElement(container)
    );

    expect(await po.getTransactionFormPo().isContinueButtonEnabled()).toBe(
      false
    );

    resolveMintingAccount(undefined);
    await runResolvedPromises();

    expect(await po.getTransactionFormPo().isContinueButtonEnabled()).toBe(
      false
    ); // still disabled without amount/destination
  });

  it("should enable continue if minting account query fails", async () => {
    setupAccount();
    vi.spyOn(ledgerApi, "queryIcrcMintingAccount").mockRejectedValue(
      new Error("network error")
    );

    const { container } = await renderModal({
      component: IcrcTokenTransactionModal,
      props: {
        ledgerCanisterId,
        universeId: ledgerCanisterId,
        token,
        transactionFee,
      },
    });

    const po = IcrcTokenTransactionModalPo.under(
      new JestPageObjectElement(container)
    );

    expect(await po.getTransactionFormPo().isContinueButtonEnabled()).toBe(
      false
    );

    await runResolvedPromises();

    // Loading flag cleared — entering valid inputs should now enable continue
    const formPo = po.getTransactionFormPo();
    await formPo.enterAddress(encodeIcrcAccount({ owner: principal(2) }));
    await formPo.enterAmount(1);

    expect(await formPo.isContinueButtonEnabled()).toBe(true);
    expect(await formPo.hasBurnAddressLabel()).toBe(false);
  });

  it("should render token in the modal title", async () => {
    const po = await renderModalComponent();

    expect(await po.getModalTitle()).toBe(`Send ${token.symbol}`);
  });

  it("should transfer tokens", async () => {
    setupAccount();

    const po = await renderModalComponent();

    const toAccount = { owner: principal(2) };
    const amount = 10;

    await po.transferToAddress({
      destinationAddress: encodeIcrcAccount(toAccount),
      amount,
    });

    expect(ledgerApi.icrcTransfer).toHaveBeenCalledTimes(1);
    expect(ledgerApi.icrcTransfer).toHaveBeenCalledWith({
      identity: mockIdentity,
      canisterId: ledgerCanisterId,
      amount: BigInt(amount) * 10n ** 18n,
      to: toAccount,
      fee: token.fee,
      createdAt: expect.any(BigInt),
    });
  });

  it("should tell the user if the transaction was already sent", async () => {
    vi.spyOn(icrcAccountsServices, "transferTokens").mockResolvedValue({
      blockIndex: 10n,
      alreadySent: true,
    });
    setupAccount();

    const nnsClose = vi.fn();
    const po = await renderModalComponent({ nnsClose });

    await po.transferToAddress({
      destinationAddress: encodeIcrcAccount({ owner: principal(2) }),
      amount: 10,
    });
    await runResolvedPromises();

    expect(nnsClose).toHaveBeenCalledTimes(1);
    expect(get(toastsStore)).toMatchObject([
      {
        level: "success",
        text: en.accounts.transaction_already_sent,
      },
    ]);
  });

  describe("when the transfer fails", () => {
    const transfer = async (err: unknown) => {
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(ledgerApi, "icrcTransfer").mockRejectedValue(err);
      setupAccount();

      const reloadSourceAccount = vi.fn();
      const nnsClose = vi.fn();
      const po = await renderModalComponent({ reloadSourceAccount, nnsClose });

      await po.transferToAddress({
        destinationAddress: encodeIcrcAccount({ owner: principal(2) }),
        amount: 10,
      });
      await runResolvedPromises();

      return { reloadSourceAccount, nnsClose };
    };

    it("should reload the account and close if the outcome is unknown", async () => {
      const { reloadSourceAccount, nnsClose } = await transfer(
        TransportError.fromCode(new HttpFetchErrorCode(new Error("fetch")))
      );

      expect(reloadSourceAccount).toHaveBeenCalledTimes(1);
      expect(nnsClose).toHaveBeenCalledTimes(1);
      expect(get(toastsStore)).not.toMatchObject(
        expect.arrayContaining([expect.objectContaining({ level: "success" })])
      );
    });

    it("should stay open after a definite failure", async () => {
      const { reloadSourceAccount, nnsClose } = await transfer(
        new Error("test")
      );

      expect(reloadSourceAccount).not.toHaveBeenCalled();
      expect(nnsClose).not.toHaveBeenCalled();
    });
  });

  describe("certified token metadata", () => {
    // The property comes from the token store, which can hold the result of an
    // uncertified query.
    const uncertifiedToken = { ...token, decimals: token.decimals + 2 };

    const renderWithUncertifiedToken = async () => {
      const { container } = await renderModal({
        component: IcrcTokenTransactionModal,
        props: {
          ledgerCanisterId,
          universeId: ledgerCanisterId,
          token: uncertifiedToken,
          transactionFee: TokenAmountV2.fromUlps({
            amount: uncertifiedToken.fee,
            token: uncertifiedToken,
          }),
        },
      });

      await runResolvedPromises();

      return IcrcTokenTransactionModalPo.under(
        new JestPageObjectElement(container)
      );
    };

    it("should query the token metadata as certified", async () => {
      setupAccount();
      await renderModalComponent();

      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledTimes(1);
      expect(ledgerApi.queryIcrcToken).toHaveBeenCalledWith({
        identity: mockIdentity,
        canisterId: ledgerCanisterId,
        certified: true,
      });
    });

    it("should disable continue until the certified metadata is loaded", async () => {
      setupAccount();
      let resolveToken: (value: typeof token) => void;
      vi.spyOn(ledgerApi, "queryIcrcToken").mockReturnValue(
        new Promise((resolve) => {
          resolveToken = resolve;
        })
      );

      const { container } = await renderModal({
        component: IcrcTokenTransactionModal,
        props: {
          ledgerCanisterId,
          universeId: ledgerCanisterId,
          token,
          transactionFee,
        },
      });

      const po = IcrcTokenTransactionModalPo.under(
        new JestPageObjectElement(container)
      );
      const formPo = po.getTransactionFormPo();

      await formPo.enterAddress(encodeIcrcAccount({ owner: principal(2) }));
      await formPo.enterAmount(1);

      expect(await formPo.isContinueButtonEnabled()).toBe(false);

      resolveToken(token);
      await runResolvedPromises();

      expect(await formPo.isContinueButtonEnabled()).toBe(true);
    });

    it("should keep continue disabled when the certified metadata fails to load", async () => {
      setupAccount();
      vi.spyOn(console, "error").mockReturnValue();
      vi.spyOn(ledgerApi, "queryIcrcToken").mockRejectedValue(
        new Error("network error")
      );

      const po = await renderModalComponent();
      const formPo = po.getTransactionFormPo();

      await formPo.enterAddress(encodeIcrcAccount({ owner: principal(2) }));
      await formPo.enterAmount(1);

      expect(await formPo.isContinueButtonEnabled()).toBe(false);
      expect(ledgerApi.icrcTransfer).not.toHaveBeenCalled();
    });

    it("should convert the amount with the certified decimals", async () => {
      setupAccount();

      const po = await renderWithUncertifiedToken();
      const toAccount = { owner: principal(2) };
      const amount = 1;

      await po.transferToAddress({
        destinationAddress: encodeIcrcAccount(toAccount),
        amount,
      });

      expect(ledgerApi.icrcTransfer).toHaveBeenCalledTimes(1);
      expect(ledgerApi.icrcTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: BigInt(amount) * 10n ** BigInt(token.decimals),
        })
      );
    });

    it("should use the certified fee", async () => {
      setupAccount();
      const certifiedToken = { ...token, fee: token.fee + 12_345n };
      vi.spyOn(ledgerApi, "queryIcrcToken").mockResolvedValue(certifiedToken);

      const po = await renderModalComponent();

      await po.transferToAddress({
        destinationAddress: encodeIcrcAccount({ owner: principal(2) }),
        amount: 1,
      });

      expect(ledgerApi.icrcTransfer).toHaveBeenCalledWith(
        expect.objectContaining({ fee: certifiedToken.fee })
      );
    });
  });

  describe("burn address", () => {
    beforeEach(() => {
      vi.spyOn(ledgerApi, "queryIcrcMintingAccount").mockResolvedValue(
        mintingAccount
      );
    });

    it("should show burn address label when destination is the minting account", async () => {
      setupAccount();
      const po = await renderModalComponent();
      const formPo = po.getTransactionFormPo();

      expect(await formPo.hasBurnAddressLabel()).toBe(false);

      await formPo.enterAddress(mintingAccountAddress);

      expect(await formPo.hasBurnAddressLabel()).toBe(true);
    });

    it("should not show burn address label for a regular address", async () => {
      setupAccount();
      const po = await renderModalComponent();
      const formPo = po.getTransactionFormPo();

      await formPo.enterAddress(encodeIcrcAccount({ owner: principal(2) }));

      expect(await formPo.hasBurnAddressLabel()).toBe(false);
    });

    it("should keep the fee visible and show burn description when destination is the minting account", async () => {
      setupAccount();
      const po = await renderModalComponent();
      const formPo = po.getTransactionFormPo();

      expect(await formPo.getTransactionFormFeePo().isPresent()).toBe(true);
      expect(await formPo.hasBurnAddressLabel()).toBe(false);

      await formPo.enterAddress(mintingAccountAddress);

      expect(await formPo.getTransactionFormFeePo().isPresent()).toBe(true);
      expect(await formPo.hasBurnAddressLabel()).toBe(true);
    });

    it("should transfer with fee 0 when destination is the minting account", async () => {
      setupAccount();
      const po = await renderModalComponent();

      await po.transferToAddress({
        destinationAddress: mintingAccountAddress,
        amount: 1,
      });

      expect(ledgerApi.icrcTransfer).toHaveBeenCalledTimes(1);
      expect(ledgerApi.icrcTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          fee: 0n,
          to: mintingAccount,
        })
      );
    });

    it("should transfer with normal fee for a regular address", async () => {
      setupAccount();
      const po = await renderModalComponent();

      await po.transferToAddress({
        destinationAddress: encodeIcrcAccount({ owner: principal(2) }),
        amount: 1,
      });

      expect(ledgerApi.icrcTransfer).toHaveBeenCalledWith(
        expect.objectContaining({ fee: token.fee })
      );
    });
  });
});
