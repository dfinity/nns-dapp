import * as ledgerApi from "$lib/api/icp-ledger.api";
import * as nnsDappApi from "$lib/api/nns-dapp.api";
import { toastsStore } from "$lib/gix";
import IncreaseNeuronStakeModal from "$lib/modals/neurons/IncreaseNeuronStakeModal.svelte";
import * as icpAccountsServices from "$lib/services/icp-accounts.services";
import * as neuronsServices from "$lib/services/neurons.services";
import { topUpNeuron } from "$lib/services/neurons.services";
import { networkEconomicsStore } from "$lib/stores/network-economics.store";
import { replacePlaceholders } from "$lib/utils/i18n.utils";
import { resetIdentity } from "$tests/mocks/auth.store.mock";
import en from "$tests/mocks/i18n.mock";
import {
  mockAccountDetails,
  mockAccountsStoreData,
} from "$tests/mocks/icp-accounts.store.mock";
import { renderModal } from "$tests/mocks/modal.mock";
import { mockNetworkEconomics } from "$tests/mocks/network-economics.mock";
import { mockFullNeuron, mockNeuron } from "$tests/mocks/neurons.mock";
import { setAccountsForTesting } from "$tests/utils/accounts.test-utils";
import { runResolvedPromises } from "$tests/utils/timers.test-utils";
import type { NeuronInfo } from "@icp-sdk/canisters/nns";
import { fireEvent } from "@testing-library/dom";
import { waitFor } from "@testing-library/svelte";
import { get } from "svelte/store";

describe("IncreaseNeuronStakeModal", () => {
  const renderTransactionModal = (neuron: NeuronInfo = mockNeuron) =>
    renderModal({
      component: IncreaseNeuronStakeModal,
      props: {
        neuron,
      },
    });

  beforeEach(() => {
    resetIdentity();

    vi.spyOn(neuronsServices, "topUpNeuron").mockResolvedValue({
      success: true,
    });
  });

  describe("when accounts store is empty", () => {
    it("should fetch accounts and render account selector", async () => {
      const mainBalanceE8s = 10_000_000n;
      vi.spyOn(ledgerApi, "queryAccountBalance").mockResolvedValue(
        mainBalanceE8s
      );
      vi.spyOn(nnsDappApi, "queryAccount").mockResolvedValue(
        mockAccountDetails
      );
      const { queryByTestId } = await renderTransactionModal();

      expect(queryByTestId("select-account-dropdown")).not.toBeInTheDocument();

      // Component is rendered after the accounts are loaded
      await waitFor(() =>
        expect(queryByTestId("select-account-dropdown")).toBeInTheDocument()
      );
    });
  });

  describe("when accounts are loaded", () => {
    beforeEach(() => {
      setAccountsForTesting(mockAccountsStoreData);
    });

    it("should tell the user if the top-up was already sent", async () => {
      vi.mocked(topUpNeuron).mockResolvedValue({
        success: true,
        alreadySent: true,
      });

      const { queryAllByText, getByTestId, container } =
        await renderTransactionModal();

      await waitFor(() =>
        expect(getByTestId("transaction-step-1")).toBeInTheDocument()
      );
      const participateButton = getByTestId("transaction-button-next");
      expect(participateButton?.hasAttribute("disabled")).toBeTruthy();

      // Enter amount
      const icpAmount = "1";
      const input = container.querySelector("input[name='amount']");
      input && fireEvent.input(input, { target: { value: icpAmount } });
      await waitFor(() =>
        expect(participateButton?.hasAttribute("disabled")).toBe(false)
      );

      fireEvent.click(participateButton);

      await waitFor(() =>
        expect(getByTestId("transaction-step-2")).toBeTruthy()
      );
      expect(
        queryAllByText(icpAmount, { exact: false }).length
      ).toBeGreaterThan(0);

      const confirmButton = getByTestId("transaction-button-execute");
      fireEvent.click(confirmButton);

      await waitFor(() =>
        expect(get(toastsStore)).toMatchObject([
          {
            level: "success",
            text: en.accounts.transaction_already_sent,
          },
        ])
      );
    });

    it("should call top up neuron", async () => {
      const { queryAllByText, getByTestId, container } =
        await renderTransactionModal();

      await waitFor(() =>
        expect(getByTestId("transaction-step-1")).toBeInTheDocument()
      );
      const participateButton = getByTestId("transaction-button-next");
      expect(participateButton?.hasAttribute("disabled")).toBeTruthy();

      // Enter amount
      const icpAmount = "1";
      const input = container.querySelector("input[name='amount']");
      input && fireEvent.input(input, { target: { value: icpAmount } });
      await waitFor(() =>
        expect(participateButton?.hasAttribute("disabled")).toBe(false)
      );

      fireEvent.click(participateButton);

      await waitFor(() =>
        expect(getByTestId("transaction-step-2")).toBeTruthy()
      );
      expect(
        queryAllByText(icpAmount, { exact: false }).length
      ).toBeGreaterThan(0);

      const confirmButton = getByTestId("transaction-button-execute");
      fireEvent.click(confirmButton);

      await waitFor(() => expect(topUpNeuron).toBeCalled());
    });

    it("should not show success if the stake was not refreshed", async () => {
      vi.mocked(topUpNeuron).mockResolvedValue({
        success: true,
        stakeRefreshed: false,
      });

      const { getByTestId, container } = await renderTransactionModal();

      await waitFor(() =>
        expect(getByTestId("transaction-step-1")).toBeInTheDocument()
      );
      const participateButton = getByTestId("transaction-button-next");
      const input = container.querySelector("input[name='amount']");
      input && fireEvent.input(input, { target: { value: "1" } });
      await waitFor(() =>
        expect(participateButton?.hasAttribute("disabled")).toBe(false)
      );
      fireEvent.click(participateButton);
      await waitFor(() =>
        expect(getByTestId("transaction-step-2")).toBeTruthy()
      );
      fireEvent.click(getByTestId("transaction-button-execute"));

      await waitFor(() => expect(topUpNeuron).toBeCalled());
      await runResolvedPromises();
      expect(get(toastsStore)).toEqual([]);
    });

    it("should refuse an amount below the minimum stake if the session is not the controller", async () => {
      vi.spyOn(ledgerApi, "queryAccountBalance").mockResolvedValue(
        mockFullNeuron.cachedNeuronStake
      );
      networkEconomicsStore.setParameters({
        parameters: mockNetworkEconomics,
        certified: true,
      });

      const { getByTestId, getByText, container } =
        await renderTransactionModal({
          ...mockNeuron,
          fullNeuron: {
            ...mockFullNeuron,
            controller: "aaaaa-aa",
          },
        });

      await waitFor(() =>
        expect(getByTestId("transaction-step-1")).toBeInTheDocument()
      );
      const participateButton = getByTestId("transaction-button-next");
      const input = container.querySelector("input[name='amount']");

      input && fireEvent.input(input, { target: { value: "0.5" } });
      await waitFor(() =>
        expect(
          getByText(
            replacePlaceholders(
              en.error.amount_not_enough_top_up_not_controlled_neuron,
              { $amount: "1.00" }
            )
          )
        ).toBeInTheDocument()
      );
      expect(participateButton?.hasAttribute("disabled")).toBe(true);

      input && fireEvent.input(input, { target: { value: "1" } });
      await waitFor(() =>
        expect(participateButton?.hasAttribute("disabled")).toBe(false)
      );
    });

    it("should accept a retry of a saved attempt below the minimum stake", async () => {
      vi.spyOn(ledgerApi, "queryAccountBalance").mockResolvedValue(
        mockFullNeuron.cachedNeuronStake
      );
      vi.spyOn(icpAccountsServices, "hasPendingIcpTransfer").mockReturnValue(
        true
      );
      networkEconomicsStore.setParameters({
        parameters: mockNetworkEconomics,
        certified: true,
      });

      const { getByTestId, container } = await renderTransactionModal({
        ...mockNeuron,
        fullNeuron: {
          ...mockFullNeuron,
          controller: "aaaaa-aa",
        },
      });

      await waitFor(() =>
        expect(getByTestId("transaction-step-1")).toBeInTheDocument()
      );
      const participateButton = getByTestId("transaction-button-next");
      const input = container.querySelector("input[name='amount']");
      input && fireEvent.input(input, { target: { value: "0.5" } });
      await waitFor(() =>
        expect(participateButton?.hasAttribute("disabled")).toBe(false)
      );
    });
  });
});
