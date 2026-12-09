<script lang="ts">
  import NeuronsTable from "$lib/components/neurons/NeuronsTable/NeuronsTable.svelte";
  import EmptyMessage from "$lib/components/ui/EmptyMessage.svelte";
  import UsdValueBanner from "$lib/components/ui/UsdValueBanner.svelte";
  import { pageStore } from "$lib/derived/page.derived";
  import { createSnsTopicsProjectStore } from "$lib/derived/sns-topics.derived";
  import {
    snsOnlyProjectStore,
    snsProjectSelectedStore,
  } from "$lib/derived/sns/sns-selected-project.derived";
  import { nonEmptySnsNeuronStore } from "$lib/derived/sns/sns-sorted-neurons.derived";
  import { loadSnsAccounts } from "$lib/services/sns-accounts.services";
  import { claimNextNeuronIfNeeded } from "$lib/services/sns-neurons-check-balances.services";
  import { syncSnsNeurons } from "$lib/services/sns-neurons.services";
  import { authStore } from "$lib/stores/auth.store";
  import { i18n } from "$lib/stores/i18n";
  import { snsNeuronsStore } from "$lib/stores/sns-neurons.store";
  import { stakingRewardsStore } from "$lib/stores/staking-rewards.store";
  import { tickersStore } from "$lib/stores/tickers.store";
  import type { TableNeuron } from "$lib/types/neurons-table";
  import type { SnsSummary } from "$lib/types/sns";
  import type { TopicInfoWithUnknown } from "$lib/types/sns-aggregator";
  import { replacePlaceholders } from "$lib/utils/i18n.utils";
  import { tableNeuronsFromSnsNeurons } from "$lib/utils/neurons-table.utils";
  import { getTotalStakeInUsd } from "$lib/utils/staking.utils";
  import { isTokenWithoutPrice } from "$lib/utils/token.utils";
  import { IconNeuronsPage, Spinner } from "@dfinity/gix-components";
  import { nonNullish } from "@dfinity/utils";
  import { Principal } from "@icp-sdk/core/principal";

  let loading = true;

  const syncNeuronsForProject = async (
    selectedProjectCanisterId: Principal | undefined
  ): Promise<void> => {
    if (selectedProjectCanisterId !== undefined) {
      loading = true;
      await Promise.all([
        syncSnsNeurons(selectedProjectCanisterId),
        loadSnsAccounts({ rootCanisterId: selectedProjectCanisterId }),
      ]);
      loading = false;
    }
  };

  $: syncNeuronsForProject($snsOnlyProjectStore);

  let summary: SnsSummary | undefined;
  $: summary = $snsProjectSelectedStore?.summary;

  const topicInfosStore = createSnsTopicsProjectStore($snsOnlyProjectStore);
  let topicInfos: TopicInfoWithUnknown[];
  $: topicInfos = $topicInfosStore ?? [];

  let tableNeurons: TableNeuron[] = [];
  $: tableNeurons = nonNullish(summary)
    ? tableNeuronsFromSnsNeurons({
        universe: $pageStore.universe,
        token: summary.token,
        identity: $authStore.identity,
        i18n: $i18n,
        snsNeurons: $nonEmptySnsNeuronStore,
        tickersStore: $tickersStore,
        ledgerCanisterId: summary.ledgerCanisterId,
        topicInfos,
        stakingRewardsResult: $stakingRewardsStore,
      })
    : [];

  let isTokenPriceKnown: boolean;
  $: isTokenPriceKnown =
    nonNullish($tickersStore) &&
    $tickersStore !== "error" &&
    nonNullish(summary) &&
    summary.ledgerCanisterId.toText() in $tickersStore;

  let showUsdValueBanner: boolean;
  $: showUsdValueBanner = !isTokenWithoutPrice({
    tickers: $tickersStore,
    ledgerCanisterId: summary?.ledgerCanisterId.toText(),
  });

  let totalStakeInUsd: number | undefined;
  $: totalStakeInUsd = isTokenPriceKnown
    ? getTotalStakeInUsd(tableNeurons)
    : undefined;

  $: claimNextNeuronIfNeeded({
    rootCanisterId: $snsOnlyProjectStore,
    neurons:
      $snsOnlyProjectStore &&
      $snsNeuronsStore[$snsOnlyProjectStore.toText()]?.neurons,
  });
</script>

<div class="wrapper" data-tid="sns-neurons-component">
  {#if loading}
    <Spinner />
  {:else if tableNeurons.length > 0}
    {#if showUsdValueBanner}
      <UsdValueBanner
        usdAmount={totalStakeInUsd}
        hasUnpricedTokens={!isTokenPriceKnown}
      >
        <IconNeuronsPage slot="icon" />
      </UsdValueBanner>
    {/if}
    <NeuronsTable neurons={tableNeurons} />
  {:else if nonNullish(summary)}
    <EmptyMessage
      >{replacePlaceholders($i18n.sns_neurons.text, {
        $project: summary.metadata.name,
        $tokenSymbol: summary.token.symbol,
      })}</EmptyMessage
    >
  {/if}
</div>

<style lang="scss">
  .wrapper {
    display: flex;
    flex-direction: column;
    gap: var(--padding-2x);
  }
</style>
