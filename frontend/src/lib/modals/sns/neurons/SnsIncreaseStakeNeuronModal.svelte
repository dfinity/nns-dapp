<script lang="ts">
  import TestIdWrapper from "$lib/components/common/TestIdWrapper.svelte";
  import { PRICE_NOT_AVAILABLE } from "$lib/constants/constants";
  import { projectSlugMapStore } from "$lib/derived/analytics.derived";
  import { snsProjectSelectedStore } from "$lib/derived/sns/sns-selected-project.derived";
  import { snsSelectedTransactionFeeStore } from "$lib/derived/sns/sns-selected-transaction-fee.store";
  import { snsTokenSymbolSelectedStore } from "$lib/derived/sns/sns-token-symbol-selected.store";
  import { tokenPriceStore } from "$lib/derived/token-price.derived";
  import SnsNeuronTransactionModal from "$lib/modals/sns/neurons/SnsNeuronTransactionModal.svelte";
  import { analytics } from "$lib/services/analytics.services";
  import { increaseStakeNeuron } from "$lib/services/sns-neurons.services";
  import { startBusy, stopBusy } from "$lib/stores/busy.store";
  import { i18n } from "$lib/stores/i18n";
  import { toastsSuccess } from "$lib/stores/toasts.store";
  import type { NewTransaction } from "$lib/types/transaction";
  import { replacePlaceholders } from "$lib/utils/i18n.utils";
  import { toTokenAmountV2 } from "$lib/utils/token.utils";
  import type { WizardStep } from "$lib/gix";
  import type { Principal } from "@icp-sdk/core/principal";
  import type { SnsGovernanceDid } from "@icp-sdk/canisters/sns";
  import { type Token, TokenAmountV2, nonNullish } from "@dfinity/utils";
  import { createEventDispatcher } from "svelte";
  import type { Readable } from "svelte/store";

  export let neuronId: SnsGovernanceDid.NeuronId;
  export let token: Token;
  export let rootCanisterId: Principal;
  export let reloadNeuron: () => Promise<void>;

  let currentStep: WizardStep | undefined;

  let title: string;
  $: title =
    currentStep?.name === "Form"
      ? $i18n.neurons.top_up_neuron
      : $i18n.accounts.review_transaction;

  let tokenPrice: Readable<number | undefined>;
  $: tokenPrice = tokenPriceStore(token);

  const dispatcher = createEventDispatcher();
  const increaseStake = async ({
    detail: { amount, sourceAccount: account },
  }: CustomEvent<NewTransaction>) => {
    startBusy({
      initiator: "stake-sns-neuron",
      labelKey: "neurons.may_take_while",
    });

    const { success, unknownOutcome, alreadySent, stakeRefreshed } =
      await increaseStakeNeuron({
        rootCanisterId,
        amount,
        account,
        neuronId,
      });

    await reloadNeuron();

    if (success) {
      // If the stake was not refreshed, `increaseStakeNeuron` shows a warning instead.
      if (stakeRefreshed !== false) {
        toastsSuccess({
          labelKey: alreadySent
            ? "accounts.transaction_already_sent"
            : "accounts.transaction_success",
        });
      }

      const usdAmount = nonNullish($tokenPrice)
        ? ($tokenPrice * amount).toFixed(1)
        : PRICE_NOT_AVAILABLE;

      analytics.event("sns-stake-topup-neuron", {
        tokenAmount: amount.toString(),
        project:
          $projectSlugMapStore.get(rootCanisterId.toText()) ??
          rootCanisterId.toText(),
        usdAmount,
      });
    }

    // After an unknown outcome, the modal closes, so that the user checks the balance before a new send.
    if (success || unknownOutcome === true) {
      dispatcher("nnsClose");
    }

    stopBusy("stake-sns-neuron");
  };

  let governanceCanisterId: Principal | undefined;
  $: governanceCanisterId =
    $snsProjectSelectedStore?.summary.governanceCanisterId;

  let transactionFee: TokenAmountV2 | undefined = undefined;
  $: transactionFee = toTokenAmountV2($snsSelectedTransactionFeeStore);
</script>

<TestIdWrapper testId="sns-increase-stake-neuron-modal-component">
  {#if nonNullish(governanceCanisterId) && nonNullish(transactionFee)}
    <SnsNeuronTransactionModal
      {rootCanisterId}
      on:nnsSubmit={increaseStake}
      on:nnsClose
      bind:currentStep
      {token}
      {transactionFee}
      {governanceCanisterId}
    >
      <svelte:fragment slot="title"
        >{title ?? $i18n.accounts.send}</svelte:fragment
      >
      <p slot="description" class="value no-margin">
        {replacePlaceholders($i18n.accounts.sns_transaction_description, {
          $token: $snsTokenSymbolSelectedStore?.symbol ?? "",
        })}
      </p>
    </SnsNeuronTransactionModal>
  {/if}
</TestIdWrapper>
