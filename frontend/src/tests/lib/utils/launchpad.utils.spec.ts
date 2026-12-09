import CreateSnsProposalCard from "$lib/components/launchpad/CreateSnsProposalCard.svelte";
import OngoingProjectCard from "$lib/components/launchpad/OngoingProjectCard.svelte";
import UpcomingProjectCard from "$lib/components/launchpad/UpcomingProjectCard.svelte";
import { SEERS_ROOT_CANISTER_ID } from "$lib/constants/canister-ids.constants";
import {
  compareLaunchpadSnsProjects,
  compareSnsProjectsAbandonedLast,
  compareSnsProjectsByIcpTreasury,
  compareSnsProjectsByMarketCap,
  compareSnsProjectsByProposalActivity,
  compareSnsProjectsUndefinedIcpTreasuryLast,
  compareSnsProjectsUndefinedMarketCapLast,
  compareSnsProjectsUndefinedProposalActivityLast,
  getUpcomingLaunchesCards,
} from "$lib/utils/launchpad.utils";
import { mockProposalInfo } from "$tests/mocks/proposal.mock";
import {
  createMockSnsFullProject,
  mockIcpTreasuryMetrics,
  mockSnsMetrics,
  principal,
} from "$tests/mocks/sns-projects.mock";
import {
  ProposalStatus,
  Topic,
  type ProposalInfo,
} from "@icp-sdk/canisters/nns";
import { SnsSwapLifecycle } from "@icp-sdk/canisters/sns";
import { Principal } from "@icp-sdk/core/principal";

// Root canister IDs in SNS_FDV_USD_SNAPSHOT, from large to small FDV.
const largeFdvRootCanisterId = Principal.fromText(
  "leu43-oiaaa-aaaaq-aadgq-cai"
);
const mediumFdvRootCanisterId = Principal.fromText(
  "ju4gz-6iaaa-aaaaq-aaeva-cai"
);
const smallFdvRootCanisterId = Principal.fromText(
  "l7ra6-uqaaa-aaaaq-aadea-cai"
);

describe("Launchpad utils", () => {
  describe("getUpcomingLaunchesCards", () => {
    it('ignores not "Open" or "Adopted" sns projects', () => {
      const abortedSnsProject = createMockSnsFullProject({
        rootCanisterId: principal(1),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Aborted,
        },
      });
      const committedSnsProject = createMockSnsFullProject({
        rootCanisterId: principal(2),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Committed,
        },
      });
      const pendingSnsProject = createMockSnsFullProject({
        rootCanisterId: principal(3),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Pending,
        },
      });
      const cards = getUpcomingLaunchesCards({
        snsProjects: [
          abortedSnsProject,
          committedSnsProject,
          pendingSnsProject,
        ],
        openSnsProposals: [],
      });

      expect(cards).toEqual([]);
    });

    it("returns all type of cards", () => {
      const openSnsProject1 = createMockSnsFullProject({
        rootCanisterId: principal(1),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Open,
          swapOpenTimestampSeconds: BigInt(168_000_000),
          projectName: "Project 1",
        },
      });
      const adoptedSnsProject1 = createMockSnsFullProject({
        rootCanisterId: principal(2),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Adopted,
          swapOpenTimestampSeconds: BigInt(168_000_000),
          projectName: "Project 2",
        },
      });
      const openProposal1: ProposalInfo = {
        ...mockProposalInfo,
        deadlineTimestampSeconds: 168_000_000n,
        topic: Topic.SnsAndCommunityFund,
        status: ProposalStatus.Open,
      };

      const cards = getUpcomingLaunchesCards({
        snsProjects: [openSnsProject1, adoptedSnsProject1],
        openSnsProposals: [openProposal1],
      });

      expect(cards.length).toBe(3);
      expect(cards).toEqual([
        {
          Component: OngoingProjectCard,
          props: { summary: openSnsProject1.summary },
        },
        {
          Component: CreateSnsProposalCard,
          props: { proposalInfo: openProposal1 },
        },
        {
          Component: UpcomingProjectCard,
          props: { summary: adoptedSnsProject1.summary },
        },
      ]);
    });

    it("returns cards in the correct order", () => {
      const openSnsProject1 = createMockSnsFullProject({
        rootCanisterId: principal(1),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Open,
          swapOpenTimestampSeconds: BigInt(200_000_000),
          projectName: "Project 1",
        },
      });
      const openSnsProject2 = createMockSnsFullProject({
        rootCanisterId: principal(1),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Open,
          swapOpenTimestampSeconds: BigInt(100_000_000),
          projectName: "Project 2",
        },
      });
      const adoptedSnsProject1 = createMockSnsFullProject({
        rootCanisterId: principal(2),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Adopted,
          swapOpenTimestampSeconds: BigInt(200_000_000),
          projectName: "Project 2",
        },
      });
      const adoptedSnsProject2 = createMockSnsFullProject({
        rootCanisterId: principal(2),
        summaryParams: {
          lifecycle: SnsSwapLifecycle.Adopted,
          swapOpenTimestampSeconds: BigInt(100_000_000),
          projectName: "Project 3",
        },
      });
      const openProposal1: ProposalInfo = {
        ...mockProposalInfo,
        deadlineTimestampSeconds: 200_000_000n,
        topic: Topic.SnsAndCommunityFund,
        status: ProposalStatus.Open,
      };
      const openProposal2: ProposalInfo = {
        ...mockProposalInfo,
        deadlineTimestampSeconds: 100_000_000n,
        topic: Topic.SnsAndCommunityFund,
        status: ProposalStatus.Open,
      };

      const cards = getUpcomingLaunchesCards({
        snsProjects: [
          adoptedSnsProject1,
          adoptedSnsProject2,
          openSnsProject1,
          openSnsProject2,
        ],
        openSnsProposals: [openProposal1, openProposal2],
      });

      expect(cards.length).toBe(6);
      expect(cards).toEqual([
        {
          Component: OngoingProjectCard,
          props: { summary: openSnsProject2.summary },
        },
        {
          Component: OngoingProjectCard,
          props: { summary: openSnsProject1.summary },
        },
        {
          Component: CreateSnsProposalCard,
          props: { proposalInfo: openProposal2 },
        },
        {
          Component: CreateSnsProposalCard,
          props: { proposalInfo: openProposal1 },
        },
        {
          Component: UpcomingProjectCard,
          props: { summary: adoptedSnsProject2.summary },
        },
        {
          Component: UpcomingProjectCard,
          props: { summary: adoptedSnsProject1.summary },
        },
      ]);
    });
  });

  describe("compareSnsProjectsAbandonedLast", () => {
    const project = createMockSnsFullProject({
      rootCanisterId: principal(2),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
      },
    });
    const abandonedProject = createMockSnsFullProject({
      rootCanisterId: Principal.fromText(SEERS_ROOT_CANISTER_ID),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
      },
    });

    it("returns 1 when treasury not available for the `a` project but available for the `b` project", () => {
      expect(compareSnsProjectsAbandonedLast(abandonedProject, project)).toBe(
        1
      );
    });

    it("returns -1 when treasury not available for the `b` project", () => {
      expect(compareSnsProjectsAbandonedLast(project, abandonedProject)).toBe(
        -1
      );
    });

    it("returns 0 when `a` and `b` have the same treasury availability", () => {
      expect(compareSnsProjectsAbandonedLast(project, project)).toBe(0);
      expect(
        compareSnsProjectsAbandonedLast(abandonedProject, abandonedProject)
      ).toBe(0);
    });
  });

  describe("compareSnsProjectsUndefinedIcpTreasuryLast", () => {
    const projectWithoutMetrics = createMockSnsFullProject({
      rootCanisterId: principal(1),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
        treasury_metrics: undefined,
      },
    });
    const projectWithMetrics = createMockSnsFullProject({
      rootCanisterId: principal(2),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
      },
    });

    it("returns 1 when treasury not available for the `a` project but available for the `b` project", () => {
      expect(
        compareSnsProjectsUndefinedIcpTreasuryLast(
          projectWithoutMetrics,
          projectWithMetrics
        )
      ).toBe(1);
    });

    it("returns -1 when treasury not available for the `b` project", () => {
      expect(
        compareSnsProjectsUndefinedIcpTreasuryLast(
          projectWithMetrics,
          projectWithoutMetrics
        )
      ).toBe(-1);
    });

    it("returns 0 when `a` and `b` have the same treasury availability", () => {
      expect(
        compareSnsProjectsUndefinedIcpTreasuryLast(
          projectWithMetrics,
          projectWithMetrics
        )
      ).toBe(0);
      expect(
        compareSnsProjectsUndefinedIcpTreasuryLast(
          projectWithoutMetrics,
          projectWithoutMetrics
        )
      ).toBe(0);
    });
  });

  describe("compareSnsProjectsUndefinedProposalActivityLast", () => {
    const projectWithoutActivity = createMockSnsFullProject({
      rootCanisterId: principal(1),
      summaryParams: {},
      metrics: undefined,
    });
    const projectWithActivity = createMockSnsFullProject({
      rootCanisterId: principal(2),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
        num_recently_executed_proposals: 20,
      },
    });

    it("returns 1 when activity not available for the `a` project", () => {
      expect(
        compareSnsProjectsUndefinedProposalActivityLast(
          projectWithoutActivity,
          projectWithActivity
        )
      ).toBe(1);
    });

    it("returns -1 when activity not available for the `b` project", () => {
      expect(
        compareSnsProjectsUndefinedProposalActivityLast(
          projectWithActivity,
          projectWithoutActivity
        )
      ).toBe(-1);
    });

    it("returns 0 when `a` and `b` have the same proposal activity availability", () => {
      expect(
        compareSnsProjectsUndefinedProposalActivityLast(
          projectWithActivity,
          projectWithActivity
        )
      ).toBe(0);
      expect(
        compareSnsProjectsUndefinedProposalActivityLast(
          projectWithoutActivity,
          projectWithoutActivity
        )
      ).toBe(0);
    });
  });

  describe("compareSnsProjectsUndefinedMarketCapLast", () => {
    const testProject = createMockSnsFullProject({
      rootCanisterId: smallFdvRootCanisterId,
      summaryParams: {},
    });
    const projectWithoutPrice = createMockSnsFullProject({
      rootCanisterId: principal(2),
      summaryParams: {},
    });

    it("returns 1 when prices not available for the `a` project", () => {
      expect(
        compareSnsProjectsUndefinedMarketCapLast(
          projectWithoutPrice,
          testProject
        )
      ).toBe(1);
    });

    it("returns -1 when prices not available for the `b` project", () => {
      expect(
        compareSnsProjectsUndefinedMarketCapLast(
          testProject,
          projectWithoutPrice
        )
      ).toBe(-1);
    });

    it("returns 0 when `a` and `b` have same prices availability", () => {
      expect(
        compareSnsProjectsUndefinedMarketCapLast(testProject, testProject)
      ).toBe(0);
      expect(
        compareSnsProjectsUndefinedMarketCapLast(
          projectWithoutPrice,
          projectWithoutPrice
        )
      ).toBe(0);
    });
  });

  describe("compareSnsProjectsByProposalActivity", () => {
    const projectWith5Proposals = createMockSnsFullProject({
      rootCanisterId: principal(1),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
        num_recently_executed_proposals: 5,
      },
    });
    const projectWith22Proposals = createMockSnsFullProject({
      rootCanisterId: principal(2),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
        num_recently_executed_proposals: 22,
      },
    });

    it("returns 1 when the `a` project has more activity", () => {
      expect(
        compareSnsProjectsByProposalActivity(
          projectWith5Proposals,
          projectWith22Proposals
        )
      ).toBe(1);
    });

    it("returns -1 when the `b` project has more activity", () => {
      expect(
        compareSnsProjectsByProposalActivity(
          projectWith22Proposals,
          projectWith5Proposals
        )
      ).toBe(-1);
    });

    it("returns 0 when `a` and `b` have same activity", () => {
      expect(
        compareSnsProjectsByProposalActivity(
          projectWith22Proposals,
          projectWith22Proposals
        )
      ).toBe(0);
      expect(
        compareSnsProjectsByProposalActivity(
          projectWith5Proposals,
          projectWith5Proposals
        )
      ).toBe(0);
    });
  });

  describe("compareSnsProjectsByMarketCap", () => {
    const projectWithSmallMarketCap = createMockSnsFullProject({
      rootCanisterId: smallFdvRootCanisterId,
      summaryParams: {},
    });
    const projectWithLargeMarketCap = createMockSnsFullProject({
      rootCanisterId: largeFdvRootCanisterId,
      summaryParams: {},
    });

    it("Returns 1 if `a` has a smaller fully diluted valuation than `b`", () => {
      expect(
        compareSnsProjectsByMarketCap(
          projectWithSmallMarketCap,
          projectWithLargeMarketCap
        )
      ).toBe(1);
    });

    it("Returns -1 if `a` has a larger fully diluted valuation than `b`", () => {
      expect(
        compareSnsProjectsByMarketCap(
          projectWithLargeMarketCap,
          projectWithSmallMarketCap
        )
      ).toBe(-1);
    });

    it("Returns 0 if `a` has the same fully diluted valuation as `b`", () => {
      expect(
        compareSnsProjectsByMarketCap(
          projectWithSmallMarketCap,
          projectWithSmallMarketCap
        )
      ).toBe(0);
      expect(
        compareSnsProjectsByMarketCap(
          projectWithLargeMarketCap,
          projectWithLargeMarketCap
        )
      ).toBe(0);
    });
  });

  describe("compareSnsProjectsByIcpTreasury", () => {
    const project100Percent = createMockSnsFullProject({
      rootCanisterId: principal(1),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
        treasury_metrics: [
          {
            ...mockIcpTreasuryMetrics,
            amount_e8s: 100_000_000,
            original_amount_e8s: 100_000_000,
          },
        ],
      },
    });
    const project25Percent = createMockSnsFullProject({
      rootCanisterId: principal(2),
      summaryParams: {},
      metrics: {
        ...mockSnsMetrics,
        treasury_metrics: [
          {
            ...mockIcpTreasuryMetrics,
            amount_e8s: 25_000_000,
            original_amount_e8s: 100_000_000,
          },
        ],
      },
    });

    it("returns -1 when project `a` has more treasury left than project `b`", () => {
      expect(
        compareSnsProjectsByIcpTreasury(project100Percent, project25Percent)
      ).toBe(-1);
    });

    it("returns 1 when project `b` has more treasury left than project `a`", () => {
      expect(
        compareSnsProjectsByIcpTreasury(project25Percent, project100Percent)
      ).toBe(1);
    });

    it("returns 0 when `a` and `b` have the same treasury left", () => {
      expect(
        compareSnsProjectsByIcpTreasury(project100Percent, project100Percent)
      ).toBe(0);
      expect(
        compareSnsProjectsByIcpTreasury(project25Percent, project25Percent)
      ).toBe(0);
    });
  });

  describe("compareLaunchpadSnsProjects", () => {
    const summaryParams = (name: string) => ({ projectName: name });
    const mockMetrics = (proposals, treasuryPercent) => ({
      ...mockSnsMetrics,
      num_recently_executed_proposals: proposals,
      treasury_metrics: [
        {
          ...mockIcpTreasuryMetrics,
          amount_e8s: treasuryPercent * 1_000_000_000,
          original_amount_e8s: 1_000_000_000,
        },
      ],
    });
    const projectWithoutMetrics = createMockSnsFullProject({
      rootCanisterId: smallFdvRootCanisterId,
      summaryParams: summaryParams("Project Without Metrics"),
      metrics: undefined,
    });
    const projectWith50Proposals = createMockSnsFullProject({
      rootCanisterId: smallFdvRootCanisterId,
      summaryParams: summaryParams("Project With 50 Proposals"),
      metrics: mockMetrics(50, 10),
    });
    const abandonedProject = createMockSnsFullProject({
      rootCanisterId: Principal.fromText(SEERS_ROOT_CANISTER_ID),
      summaryParams: summaryParams("Abandoned Project"),
      metrics: mockMetrics(50, 10),
    });
    const projectWith100Proposals = createMockSnsFullProject({
      rootCanisterId: smallFdvRootCanisterId,
      summaryParams: summaryParams("Project With 100 Proposals"),
      metrics: mockMetrics(100, 10),
    });
    const projectTreasury100Percent = createMockSnsFullProject({
      rootCanisterId: smallFdvRootCanisterId,
      summaryParams: summaryParams("Project Treasury 100%"),
      metrics: mockMetrics(2, 100),
    });
    const projectTreasury25Percent = createMockSnsFullProject({
      rootCanisterId: smallFdvRootCanisterId,
      summaryParams: summaryParams("Project Treasury 25%"),
      metrics: mockMetrics(2, 25),
    });
    const projectWithSmallMarketCap = createMockSnsFullProject({
      rootCanisterId: mediumFdvRootCanisterId,
      summaryParams: summaryParams(
        "Project With Small Fully Diluted Valuation"
      ),
      metrics: mockMetrics(2, 10),
    });
    const projectWithLargeMarketCap = createMockSnsFullProject({
      rootCanisterId: largeFdvRootCanisterId,
      summaryParams: summaryParams(
        "Project With Large Fully Diluted Valuation"
      ),
      metrics: mockMetrics(2, 10),
    });
    const projectWithoutMarketCap = createMockSnsFullProject({
      rootCanisterId: principal(1),
      summaryParams: summaryParams("Project Without Fully Diluted Valuation"),
      metrics: mockMetrics(100, 10),
    });

    it("returns -1 when project `a` has more treasury left than project `b`", () => {
      const projects = [
        projectTreasury25Percent,
        projectWithoutMetrics,
        projectWith50Proposals,
        abandonedProject,
        projectWithSmallMarketCap,
        projectTreasury100Percent,
        projectWithLargeMarketCap,
        projectWith100Proposals,
        projectWithoutMarketCap,
      ];
      const sortedProjects = projects.sort(compareLaunchpadSnsProjects);
      const sortedProjectNames = sortedProjects.map(
        (project) => project.summary.metadata.name
      );

      expect(sortedProjectNames).toEqual([
        "Project With Large Fully Diluted Valuation",
        "Project With Small Fully Diluted Valuation",
        "Project With 100 Proposals",
        "Project With 50 Proposals",
        "Project Treasury 100%",
        "Project Treasury 25%",
        "Project Without Fully Diluted Valuation",
        "Project Without Metrics",
        "Abandoned Project",
      ]);
    });
  });
});
