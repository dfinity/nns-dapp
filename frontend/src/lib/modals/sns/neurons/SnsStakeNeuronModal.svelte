<script lang="ts">
  import { goto } from "$app/navigation";
  import { PRICE_NOT_AVAILABLE } from "$lib/constants/constants";
  import { E8S_PER_ICP } from "$lib/constants/icp.constants";
  import { projectSlugMapStore } from "$lib/derived/analytics.derived";
  import { snsParametersStore } from "$lib/derived/sns-parameters.derived";
  import { tokenPriceStore } from "$lib/derived/token-price.derived";
  import SnsNeuronTransactionModal from "$lib/modals/sns/neurons/SnsNeuronTransactionModal.svelte";
  import { analytics } from "$lib/services/analytics.services";
  import { stakeNeuron } from "$lib/services/sns-neurons.services";
  import { startBusy, stopBusy } from "$lib/stores/busy.store";
  import { i18n } from "$lib/stores/i18n";
  import { toastsSuccess } from "$lib/stores/toasts.store";
  import type {
    NewTransaction,
    ValidateAmountFn,
  } from "$lib/types/transaction";
  import { replacePlaceholders } from "$lib/utils/i18n.utils";
  import { buildNeuronsUrl } from "$lib/utils/navigation.utils";
  import type { WizardStep } from "$lib/gix";
  import type { Principal } from "@icp-sdk/core/principal";
  import type { SnsGovernanceDid } from "@icp-sdk/canisters/sns";
  import {
    fromNullable,
    nonNullish,
    type Token,
    type TokenAmountV2,
  } from "@dfinity/utils";
  import { createEventDispatcher } from "svelte";
  import type { Readable } from "svelte/store";

  export let token: Token;
  export let rootCanisterId: Principal;
  export let governanceCanisterId: Principal;
  export let transactionFee: TokenAmountV2;

  let currentStep: WizardStep | undefined;

  let stakeNeuronText = replacePlaceholders(
    $i18n.sns_neurons.stake_sns_neuron,
    {
      $tokenSymbol: token.symbol,
    }
  );

  let title: string;
  $: title =
    currentStep?.name === "Form"
      ? stakeNeuronText
      : $i18n.accounts.review_transaction;

  let parameters: SnsGovernanceDid.NervousSystemParameters | undefined;
  $: parameters = $snsParametersStore[rootCanisterId.toText()]?.parameters;
  let minimumStakeE8s: bigint | undefined;
  $: minimumStakeE8s = fromNullable(parameters?.neuron_minimum_stake_e8s ?? []);
  let minimumStake: number | undefined;
  $: minimumStake = nonNullish(minimumStakeE8s)
    ? Number(minimumStakeE8s) / E8S_PER_ICP
    : undefined;
  let checkMinimumStake: ValidateAmountFn;
  $: checkMinimumStake = ({ amount }) => {
    if (
      nonNullish(amount) &&
      nonNullish(minimumStake) &&
      amount < minimumStake
    ) {
      return replacePlaceholders(
        $i18n.error.amount_not_enough_stake_sns_neuron,
        {
          $amount: String(minimumStake),
          $token: token.symbol,
        }
      );
    }
    return undefined;
  };
  let tokenPrice: Readable<number | undefined>;
  $: tokenPrice = tokenPriceStore(token);

  const dispatcher = createEventDispatcher();
  const stake = async ({ detail }: CustomEvent<NewTransaction>) => {
    startBusy({
      initiator: "stake-sns-neuron",
      labelKey: "neurons.may_take_while",
    });

    const { success, unknownOutcome, alreadySent, neuronClaimed } =
      await stakeNeuron({
        rootCanisterId,
        amount: detail.amount,
        account: detail.sourceAccount,
      });

    stopBusy("stake-sns-neuron");

    if (success) {
      // If the neuron was not claimed, `stakeNeuron` shows a warning instead.
      if (neuronClaimed !== false) {
        toastsSuccess({
          labelKey: alreadySent
            ? "accounts.transaction_already_sent"
            : "sns_neurons.stake_sns_neuron_success",
          substitutions: {
            $tokenSymbol: token.symbol,
          },
        });
      }

      const usdAmount = nonNullish($tokenPrice)
        ? ($tokenPrice * detail.amount).toFixed(1)
        : PRICE_NOT_AVAILABLE;

      analytics.event("sns-stake-new-neuron", {
        tokenAmount: detail.amount.toString(),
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

    // The neurons page claims the neuron of an interrupted stake.
    if (neuronClaimed === false) {
      await goto(buildNeuronsUrl({ universe: rootCanisterId.toText() }));
    }
  };
</script>

<SnsNeuronTransactionModal
  testId="sns-stake-neuron-modal-component"
  {rootCanisterId}
  on:nnsSubmit={stake}
  on:nnsClose
  bind:currentStep
  {token}
  {transactionFee}
  {governanceCanisterId}
  validateAmount={checkMinimumStake}
>
  <svelte:fragment slot="title">{title ?? $i18n.accounts.send}</svelte:fragment>
  <p slot="description" class="value no-margin">
    {stakeNeuronText}
  </p>
</SnsNeuronTransactionModal>
