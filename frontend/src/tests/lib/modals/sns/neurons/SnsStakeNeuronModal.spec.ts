import { AppPath } from "$lib/constants/routes.constants";
import { pageStore } from "$lib/derived/page.derived";
import { selectedUniverseIdStore } from "$lib/derived/selected-universe.derived";
import { snsSelectedTransactionFeeStore } from "$lib/derived/sns/sns-selected-transaction-fee.store";
import { toastsStore } from "$lib/gix";
import SnsStakeNeuronModal from "$lib/modals/sns/neurons/SnsStakeNeuronModal.svelte";
import * as snsNeuronsServices from "$lib/services/sns-neurons.services";
import { stakeNeuron } from "$lib/services/sns-neurons.services";
import { icrcAccountsStore } from "$lib/stores/icrc-accounts.store";
import { page } from "$mocks/$app/stores";
import { mockPrincipal, resetIdentity } from "$tests/mocks/auth.store.mock";
import en from "$tests/mocks/i18n.mock";
import { renderModal } from "$tests/mocks/modal.mock";
import { mockSnsMainAccount } from "$tests/mocks/sns-accounts.mock";
import { principal } from "$tests/mocks/sns-projects.mock";
import { mockSnsSelectedTransactionFeeStoreSubscribe } from "$tests/mocks/transaction-fee.mock";
import { SnsStakeNeuronModalPo } from "$tests/page-objects/SnsStakeNeuronModal.page-object";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import { setSnsProjects } from "$tests/utils/sns.test-utils";
import { setTickers } from "$tests/utils/tickers.test-utils";
import { runResolvedPromises } from "$tests/utils/timers.test-utils";
import { TokenAmount } from "@dfinity/utils";
import type { Principal } from "@icp-sdk/core/principal";
import { get, type Subscriber } from "svelte/store";

describe("SnsStakeNeuronModal", () => {
  const ledgerCanisterId = principal(3);
  const token = { name: "POP", symbol: "POP", decimals: 8 };
  const onClose = vi.fn();
  const renderTransactionModal = () =>
    renderModal({
      component: SnsStakeNeuronModal,
      props: {
        token,
        transactionFee: TokenAmount.fromE8s({
          amount: 10_000n,
          token,
        }),
        rootCanisterId: mockPrincipal,
        governanceCanisterId: mockPrincipal,
      },
      events: { nnsClose: onClose },
    });

  beforeEach(() => {
    resetIdentity();

    setSnsProjects([
      {
        rootCanisterId: mockPrincipal,
        ledgerCanisterId,
        tokenMetadata: token,
      },
    ]);
    icrcAccountsStore.set({
      ledgerCanisterId,
      accounts: {
        accounts: [mockSnsMainAccount],
        certified: true,
      },
    });

    vi.spyOn(snsNeuronsServices, "stakeNeuron").mockResolvedValue({
      success: true,
    });
    vi.spyOn(snsSelectedTransactionFeeStore, "subscribe").mockImplementation(
      mockSnsSelectedTransactionFeeStoreSubscribe()
    );
    vi.spyOn(selectedUniverseIdStore, "subscribe").mockImplementation(
      (run: Subscriber<Principal>): (() => void) => {
        run(mockPrincipal);
        return () => undefined;
      }
    );

    page.mock({ data: { universe: mockPrincipal.toText() } });
  });

  const renderComponent = async () => {
    const { container } = await renderTransactionModal();
    return SnsStakeNeuronModalPo.under(new JestPageObjectElement(container));
  };

  it("should show token in modal title", async () => {
    const po = await renderComponent();
    expect(await po.getModalTitle()).toBe("Stake POP");
  });

  it("should stake a new sns neuron", async () => {
    const amount = 10;
    const po = await renderComponent();

    expect(stakeNeuron).not.toBeCalled();
    await po.stake(amount);
    expect(stakeNeuron).toBeCalledTimes(1);
    expect(stakeNeuron).toBeCalledWith({
      account: mockSnsMainAccount,
      amount,
      rootCanisterId: mockPrincipal,
    });
  });

  it("should show that a repeated stake was already sent", async () => {
    vi.spyOn(snsNeuronsServices, "stakeNeuron").mockResolvedValue({
      success: true,
      alreadySent: true,
      neuronClaimed: true,
    });
    const po = await renderComponent();

    await po.stake(10);
    await runResolvedPromises();

    expect(get(toastsStore)).toMatchObject([
      { level: "success", text: en.accounts.transaction_already_sent },
    ]);
    expect(onClose).toBeCalledTimes(1);
  });

  it("should not show a success toast if the neuron was not claimed", async () => {
    vi.spyOn(snsNeuronsServices, "stakeNeuron").mockResolvedValue({
      success: true,
      neuronClaimed: false,
    });
    const po = await renderComponent();

    await po.stake(10);
    await runResolvedPromises();

    expect(get(toastsStore)).toEqual([]);
    expect(onClose).toBeCalledTimes(1);
    expect(get(pageStore)).toMatchObject({
      path: AppPath.Neurons,
      universe: mockPrincipal.toText(),
    });
  });

  it("should close after an unknown outcome", async () => {
    vi.spyOn(snsNeuronsServices, "stakeNeuron").mockResolvedValue({
      success: false,
      unknownOutcome: true,
    });
    const po = await renderComponent();

    await po.stake(10);
    await runResolvedPromises();

    expect(onClose).toBeCalledTimes(1);
  });

  it("should show error if amount is less than minimum stake in parameter", async () => {
    const minimumAmount = 1;
    setSnsProjects([
      {
        rootCanisterId: mockPrincipal,
        ledgerCanisterId,
        neuronMinimumStakeE8s: 100_000_000n,
      },
    ]);
    const po = await renderComponent();

    await runResolvedPromises();
    expect(
      await po.getTransactionFormPo().getContinueButtonPo().isDisabled()
    ).toBe(true);
    expect(await po.getTransactionFormPo().getAmountInputPo().hasError()).toBe(
      false
    );

    po.getTransactionFormPo().enterAmount(minimumAmount / 2);

    await runResolvedPromises();
    expect(
      await po.getTransactionFormPo().getContinueButtonPo().isDisabled()
    ).toBe(true);
    expect(await po.getTransactionFormPo().getAmountInputPo().hasError()).toBe(
      true
    );
    expect(
      await po.getTransactionFormPo().getAmountInputPo().getErrorMessage()
    ).toBe(
      "Sorry, the amount is too small. You need to stake a minimum of 1 POP."
    );
  });

  it("should display the amount in fiat value", async () => {
    setTickers({
      [ledgerCanisterId.toText()]: 100,
    });

    const po = await renderComponent();
    const amountInputPo = po.getTransactionFormPo().getAmountInputPo();

    expect(await amountInputPo.getAmount()).toBe("");
    expect(await amountInputPo.getAmountInputFiatValuePo().getFiatValue()).toBe(
      "$0.00"
    );

    await amountInputPo.enterAmount(100);

    expect(await amountInputPo.getAmount()).toEqual("100");
    expect(await amountInputPo.getAmountInputFiatValuePo().getFiatValue()).toBe(
      "$10’000.00"
    );
  });

  it("should display the balance in amount input", async () => {
    const po = await renderComponent();
    const amountInputPo = po.getTransactionFormPo().getAmountInputPo();

    expect(
      await amountInputPo.getAmountInputFiatValuePo().getBalancePo().isPresent()
    ).toBe(true);
    expect(
      await amountInputPo.getAmountInputFiatValuePo().getBalancePo().getAmount()
    ).toBe("8'901'567.12");
  });
});
