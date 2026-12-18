<script lang="ts">
  import AmountDisplay from "$lib/components/ic/AmountDisplay.svelte";
  import PrivacyAwareAmount from "$lib/components/ui/PrivacyAwareAmount.svelte";
  import { tickersStore } from "$lib/stores/tickers.store";
  import { formatNumber } from "$lib/utils/format.utils";
  import {
    arePricesLoaded,
    UnavailableTokenAmount,
  } from "$lib/utils/token.utils";
  import { nonNullish, TokenAmountV2 } from "@dfinity/utils";

  type Props = {
    amount: TokenAmountV2 | UnavailableTokenAmount;
    amountInUsd: number | undefined;
  };

  const { amount, amountInUsd }: Props = $props();

  // When the prices are loaded, an amount without a USD value is of a token
  // without a USD price.
  const showUsdValue = $derived(
    nonNullish(amountInUsd) || !arePricesLoaded($tickersStore)
  );

  const formattedValue = $derived(
    nonNullish(amountInUsd) ? formatNumber(amountInUsd) : "-/-"
  );
</script>

<div class="values" data-tid="amount-with-usd-component">
  <AmountDisplay singleLine {amount} hideValue={true} />
  {#if showUsdValue}
    <span data-tid="usd-value" class="usd-value">
      $<PrivacyAwareAmount value={formattedValue} length={3} />
    </span>
  {/if}
</div>

<style lang="scss">
  .values {
    display: flex;
    flex-direction: column;
    gap: var(--padding-0_5x);
    align-items: flex-end;

    .usd-value {
      color: var(--text-description);
      font-size: var(--font-size-small);
    }
  }
</style>
