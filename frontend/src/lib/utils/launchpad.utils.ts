import CreateSnsProposalCard from "$lib/components/launchpad/CreateSnsProposalCard.svelte";
import OngoingProjectCard from "$lib/components/launchpad/OngoingProjectCard.svelte";
import UpcomingProjectCard from "$lib/components/launchpad/UpcomingProjectCard.svelte";
import { abandonedProjectsCanisterId } from "$lib/constants/canister-ids.constants";
import { LAUNCHPAD_SNS_PROJECTS_ORDER } from "$lib/constants/sns-launchpad-order.constants";
import type { SnsFullProject } from "$lib/derived/sns/sns-projects.derived";
import type { ComponentWithProps } from "$lib/types/svelte";
import { compareProposalInfoByDeadlineTimestampSeconds } from "$lib/utils/portfolio.utils";
import {
  comparesByDecentralizationSaleOpenTimestampDesc,
  filterProjectsStatus,
  snsProjectIcpInTreasuryPercentage,
  snsProjectWeeklyProposalActivity,
} from "$lib/utils/projects.utils";
import {
  createAscendingComparator,
  createDescendingComparator,
  mergeComparators,
} from "$lib/utils/sort.utils";
import type { ProposalInfo } from "@icp-sdk/canisters/nns";
import { SnsSwapLifecycle } from "@icp-sdk/canisters/sns";
import type { Component } from "svelte";

export const getUpcomingLaunchesCards = ({
  snsProjects,
  openSnsProposals,
}: {
  snsProjects: SnsFullProject[];
  openSnsProposals: ProposalInfo[];
}): ComponentWithProps[] => {
  const launchedSnsCards: ComponentWithProps[] = filterProjectsStatus({
    swapLifecycle: SnsSwapLifecycle.Open,
    projects: snsProjects,
  })
    .sort(comparesByDecentralizationSaleOpenTimestampDesc)
    .reverse()
    .map<ComponentWithProps>(({ summary }) => ({
      Component: OngoingProjectCard as unknown as Component,
      props: { summary },
    }));

  const adoptedSnsProposalCards = filterProjectsStatus({
    swapLifecycle: SnsSwapLifecycle.Adopted,
    projects: snsProjects,
  })
    .sort(comparesByDecentralizationSaleOpenTimestampDesc)
    .reverse()
    .map<ComponentWithProps>(({ summary }) => ({
      Component: UpcomingProjectCard as unknown as Component,
      props: { summary },
    }));

  const openProposalCards: ComponentWithProps[] = [...openSnsProposals]
    .sort(compareProposalInfoByDeadlineTimestampSeconds)
    .map((proposalInfo) => ({
      Component: CreateSnsProposalCard as unknown as Component,
      props: { proposalInfo },
    }));

  return [
    ...launchedSnsCards,
    ...openProposalCards,
    ...adoptedSnsProposalCards,
  ];
};

export const compareSnsProjectsAbandonedLast = createAscendingComparator(
  (project: SnsFullProject) =>
    abandonedProjectsCanisterId.includes(project.rootCanisterId.toText())
);

export const compareSnsProjectsUndefinedIcpTreasuryLast =
  createAscendingComparator(
    (project: SnsFullProject) =>
      snsProjectIcpInTreasuryPercentage(project) === undefined
  );

export const compareSnsProjectsUndefinedProposalActivityLast =
  createAscendingComparator(
    (project: SnsFullProject) =>
      snsProjectWeeklyProposalActivity(project) === undefined
  );

export const compareSnsProjectsByProposalActivity = createDescendingComparator(
  (project: SnsFullProject) => snsProjectWeeklyProposalActivity(project)
);

// Projects that are not in LAUNCHPAD_SNS_PROJECTS_ORDER come last.
export const compareSnsProjectsByLaunchpadOrder = createAscendingComparator(
  ({ rootCanisterId }: SnsFullProject) => {
    const index = LAUNCHPAD_SNS_PROJECTS_ORDER.indexOf(rootCanisterId.toText());
    return index === -1 ? LAUNCHPAD_SNS_PROJECTS_ORDER.length : index;
  }
);

export const compareSnsProjectsByIcpTreasury = createDescendingComparator(
  (project: SnsFullProject) => snsProjectIcpInTreasuryPercentage(project)
);

export const compareLaunchpadSnsProjects = mergeComparators([
  compareSnsProjectsAbandonedLast,
  compareSnsProjectsByLaunchpadOrder,
  compareSnsProjectsUndefinedProposalActivityLast,
  compareSnsProjectsUndefinedIcpTreasuryLast,
  compareSnsProjectsByProposalActivity,
  compareSnsProjectsByIcpTreasury,
]);
