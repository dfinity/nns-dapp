<script lang="ts">
  import { OWN_CANISTER_ID } from "$lib/constants/canister-ids.constants";
  import { mainTransactionFeeStoreAsToken } from "$lib/derived/main-transaction-fee.derived";
  import { neuronMinimumStakeE8sStore } from "$lib/derived/network-economics.derived";
  import TransactionModal from "$lib/modals/transaction/TransactionModal.svelte";
  import {
    hasPendingIcpTransfer,
    pollAccounts,
  } from "$lib/services/icp-accounts.services";
  import {
    getNeuronAccountBalanceE8s,
    topUpNeuron,
  } from "$lib/services/neurons.services";
  import { authStore } from "$lib/stores/auth.store";
  import { startBusy, stopBusy } from "$lib/stores/busy.store";
  import { neuronsStore } from "$lib/stores/neurons.store";
  import { i18n } from "$lib/stores/i18n";
  import { toastsSuccess } from "$lib/stores/toasts.store";
  import type {
    NewTransaction,
    TransactionInit,
    ValidateAmountFn,
  } from "$lib/types/transaction";
  import { isAccountHardwareWallet } from "$lib/utils/accounts.utils";
  import { replacePlaceholders } from "$lib/utils/i18n.utils";
  import { minimumTopUpForRefreshE8s } from "$lib/utils/neuron.utils";
  import { formatTokenE8s, numberToE8s } from "$lib/utils/token.utils";
  import type { WizardStep } from "$lib/gix";
  import { isNullish, nonNullish } from "@dfinity/utils";
  import type { NeuronInfo } from "@icp-sdk/canisters/nns";
  import { createEventDispatcher, onMount } from "svelte";

  export let neuron: NeuronInfo;

  let transactionInit: TransactionInit = {
    destinationAddress: neuron.fullNeuron?.accountIdentifier,
  };

  onMount(() => {
    pollAccounts();
  });

  let currentStep: WizardStep | undefined;

  let neuronAccountBalanceE8s: bigint | undefined;
  let balanceRequested = false;
  const loadNeuronAccountBalance = async () => {
    balanceRequested = true;
    neuronAccountBalanceE8s = await getNeuronAccountBalanceE8s(
      neuron.fullNeuron
    );
  };

  // The stake can change while the form is open.
  let latestNeuron: NeuronInfo;
  $: latestNeuron =
    $neuronsStore.neurons?.find(
      ({ neuronId }) => neuronId === neuron.neuronId
    ) ?? neuron;

  let minimumTopUpE8s: bigint | undefined;
  $: minimumTopUpE8s = minimumTopUpForRefreshE8s({
    neuron: latestNeuron,
    identity: $authStore.identity,
    neuronMinimumStakeE8s: $neuronMinimumStakeE8sStore,
    neuronAccountBalanceE8s,
  });

  // The balance only matters if the session is not the controller.
  $: if (nonNullish(minimumTopUpE8s) && !balanceRequested) {
    loadNeuronAccountBalance();
  }

  let validateAmount: ValidateAmountFn;
  $: validateAmount = ({ amount, selectedAccount }) => {
    if (
      isNullish(amount) ||
      isNullish(minimumTopUpE8s) ||
      numberToE8s(amount) >= minimumTopUpE8s
    ) {
      return undefined;
    }
    // A retry of a saved attempt can only complete that attempt.
    if (
      nonNullish(selectedAccount) &&
      nonNullish(neuron.fullNeuron) &&
      hasPendingIcpTransfer({
        sourceAccount: selectedAccount,
        destinationAddress: neuron.fullNeuron.accountIdentifier,
        amount,
      })
    ) {
      return undefined;
    }
    return replacePlaceholders(
      $i18n.error.amount_not_enough_top_up_not_controlled_neuron,
      { $amount: formatTokenE8s({ value: minimumTopUpE8s, detailed: true }) }
    );
  };

  let title: string;
  $: title =
    currentStep?.name === "Form"
      ? $i18n.neurons.top_up_neuron
      : $i18n.accounts.review_transaction;

  const dispatcher = createEventDispatcher();
  const topUp = async ({
    detail: { sourceAccount, amount },
  }: CustomEvent<NewTransaction>) => {
    startBusy({
      initiator: "top-up-neuron",
      labelKey: isAccountHardwareWallet(sourceAccount)
        ? "busy_screen.pending_approval_hw"
        : "neurons.may_take_while",
    });

    const { success, unknownOutcome, alreadySent, stakeRefreshed } =
      await topUpNeuron({
        neuron,
        sourceAccount,
        amount,
      });

    // If the stake was not refreshed, `topUpNeuron` shows a warning instead.
    if (success && stakeRefreshed !== false) {
      toastsSuccess({
        labelKey: alreadySent
          ? "accounts.transaction_already_sent"
          : "accounts.transaction_success",
      });
    }

    stopBusy("top-up-neuron");

    // We close the modal in case of success or error if the selected source is not a Ledger device.
    // In case of Ledger device, the error messages might contain interesting information for the user such as "your device is idle"
    // After an unknown outcome, the modal closes, so that the user checks the balance before a new send.
    if (
      success ||
      unknownOutcome === true ||
      !isAccountHardwareWallet(sourceAccount)
    ) {
      dispatcher("nnsClose");
    }
  };
</script>

<!-- Don't show the modal if neuron doesn't have the account -->
<!-- That would be an edge case that would not happen becuase then the button won't even be there -->
{#if neuron.fullNeuron?.accountIdentifier !== undefined}
  <TransactionModal
    testId="increase-neuron-stake-modal-component"
    rootCanisterId={OWN_CANISTER_ID}
    on:nnsSubmit={topUp}
    on:nnsClose
    bind:currentStep
    {transactionInit}
    {validateAmount}
    transactionFee={$mainTransactionFeeStoreAsToken}
  >
    <svelte:fragment slot="title"
      >{title ?? $i18n.neurons.top_up_neuron}</svelte:fragment
    >
    <p slot="description" class="value no-margin">
      {replacePlaceholders($i18n.neurons.top_up_description, {
        $neuronId: neuron.neuronId.toString(),
      })}
    </p>
  </TransactionModal>
{/if}
