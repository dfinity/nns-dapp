<script lang="ts">
  import PrivacyAwareAmount from "$lib/components/ui/PrivacyAwareAmount.svelte";
  import TooltipIcon from "$lib/components/ui/TooltipIcon.svelte";
  import { PRICE_NOT_AVAILABLE_PLACEHOLDER } from "$lib/constants/constants";
  import { authSignedInStore } from "$lib/derived/auth.derived";
  import { isBalancePrivacyOptionStore } from "$lib/derived/balance-privacy-active.derived";
  import { isMobileViewportStore } from "$lib/derived/viewport.derived";
  import { i18n } from "$lib/stores/i18n";
  import { formatCurrencyNumber } from "$lib/utils/format.utils";
  import { IconRight } from "@dfinity/gix-components";
  import { nonNullish } from "@dfinity/utils";
  import type { Snippet } from "svelte";

  type Props = {
    usdAmount?: number;
    hasUnpricedTokens?: boolean;
    href: string;
    title: string;
    linkText: string;
    icon: Snippet;
  };

  const {
    usdAmount,
    hasUnpricedTokens = false,
    href,
    title,
    linkText,
    icon,
  }: Props = $props();

  // Without any priced token, a total of $0.00 would be misleading.
  const showAmount = $derived(!(hasUnpricedTokens && usdAmount === 0));

  const usdAmountFormatted = $derived(
    $authSignedInStore && nonNullish(usdAmount)
      ? formatCurrencyNumber(usdAmount)
      : PRICE_NOT_AVAILABLE_PLACEHOLDER
  );
</script>

{#snippet content()}
  <div class="header-wrapper" class:without-amount={!showAmount}>
    <div class="icon" aria-hidden="true">
      {@render icon()}
    </div>
    <div class="text-content">
      <h5 class="title">{title}</h5>
      {#if showAmount}
        <div class="amount-row">
          <p
            class="amount"
            data-tid="amount"
            aria-label={`${title}: ${
              $isBalancePrivacyOptionStore
                ? $i18n.portfolio.hidden_balance_label
                : usdAmount
            }`}
          >
            $<PrivacyAwareAmount value={usdAmountFormatted} length={3} />
          </p>
          {#if hasUnpricedTokens}
            <TooltipIcon>
              {$i18n.accounts.unpriced_tokens_warning}
            </TooltipIcon>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/snippet}

{#if $isMobileViewportStore}
  <a {href} class="header mobile" aria-label={linkText}>
    {@render content()}
    <span class="icon-link">
      <IconRight />
    </span>
  </a>
{:else}
  <div class="header">
    {@render content()}
    <a {href} class="button secondary link" aria-label={linkText}>
      {linkText}
    </a>
  </div>
{/if}

<style lang="scss">
  @use "@dfinity/gix-components/dist/styles/mixins/media";

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--padding-2x);
    background-color: var(--card-background-tint);
    border-bottom: 4px solid var(--elements-divider);

    .header-wrapper {
      display: flex;
      align-items: flex-start;
      gap: var(--padding);

      &.without-amount {
        align-items: center;
      }

      .icon {
        width: 50px;
        height: 50px;
      }

      .text-content {
        display: flex;
        flex-direction: column;

        .title {
          margin: 0;
          padding: 0;
          font-size: 12px;
          font-weight: bold;
          color: var(--text-description);

          @include media.min-width(medium) {
            font-size: 14px;
          }
        }

        .amount-row {
          display: flex;
          align-items: center;
          gap: var(--padding-0_5x);
        }

        .amount {
          margin: 0;
          padding: 0;
          font-size: 24px;
          line-height: 32px;

          @include media.min-width(medium) {
            font-size: 27px;
          }
        }
      }
    }

    .link {
      width: auto;
      min-width: 142px;
      height: auto;
      padding: var(--padding) var(--padding-2x);
      border-radius: var(--border-radius);
      min-height: var(--button-min-height);
    }
  }

  .mobile {
    text-decoration: none;

    .icon-link {
      display: flex;
      justify-content: center;
      align-items: center;
      width: 35px;
      height: 35px;
      padding: 0;
      color: var(--button-secondary-color);
      font-weight: var(--font-weight-bold);
      border: solid var(--button-border-size) var(--primary);
      border-radius: 50%;
    }
  }
</style>
