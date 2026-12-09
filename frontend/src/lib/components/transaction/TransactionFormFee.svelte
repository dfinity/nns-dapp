<script lang="ts">
  import AmountDisplay from "$lib/components/ic/AmountDisplay.svelte";
  import { selectedUniverseStore } from "$lib/derived/selected-universe.derived";
  import { i18n } from "$lib/stores/i18n";
  import { tickersStore } from "$lib/stores/tickers.store";
  import { formatUsdValue } from "$lib/utils/format.utils";
  import { getUsdValue, isTokenWithoutPrice } from "$lib/utils/token.utils";
  import { getLedgerCanisterIdFromUniverse } from "$lib/utils/universe.utils";
  import {
    isNullish,
    nonNullish,
    type TokenAmount,
    TokenAmountV2,
  } from "@dfinity/utils";

  type Props = {
    transactionFee: TokenAmount | TokenAmountV2;
    description?: string;
  };
  const { transactionFee, description = undefined }: Props = $props();

  const ledgerCanisterId = $derived(
    getLedgerCanisterIdFromUniverse($selectedUniverseStore)
  );

  const showUsdValue = $derived(
    !isTokenWithoutPrice({
      tickers: $tickersStore,
      ledgerCanisterId: ledgerCanisterId.toText(),
    })
  );

  const usdValueDisplay = $derived.by(() => {
    if (isNullish($tickersStore) || $tickersStore === "error") return 0;

    const tokenPrice = $tickersStore[ledgerCanisterId.toText()];
    const usdValue = getUsdValue({ amount: transactionFee, tokenPrice }) ?? 0;
    return formatUsdValue(usdValue);
  });
</script>

<div data-tid="transaction-form-fee">
  <p class="fee label no-margin">
    {$i18n.accounts.transaction_fee}
    {#if nonNullish(description)}
      <span class="description" data-tid="transaction-form-fee-description"
        >({description})</span
      >
    {/if}
  </p>

  <p class="value">
    <AmountDisplay amount={transactionFee} singleLine />
    {#if showUsdValue}
      <span class="usd-value" data-tid="transaction-form-fee-usd-value">
        ({usdValueDisplay})
      </span>
    {/if}
  </p>
</div>

<style lang="scss">
  @use "@dfinity/gix-components/dist/styles/mixins/fonts";

  .fee {
    padding: var(--padding-0_5x) 0;
    color: var(--text-description);
    @include fonts.small();

    .description {
      font-style: italic;
    }
  }

  .value {
    margin: 0;

    --amount-weight: var(--font-weight-bold);

    .usd-value {
      color: var(--text-description);
    }
  }
</style>
