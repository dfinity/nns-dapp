import { abandonedProjectsCanisterId } from "$lib/constants/canister-ids.constants";
import { isDesktopViewportStore } from "$lib/derived/viewport.derived";
import Portfolio from "$lib/pages/Portfolio.svelte";
import type { TableProject } from "$lib/types/staking";
import type { UserToken, UserTokenData } from "$lib/types/tokens-page";
import type { StakingRewardResult } from "$lib/utils/staking-rewards.utils";
import { UnavailableTokenAmount } from "$lib/utils/token.utils";
import { resetIdentity, setNoIdentity } from "$tests/mocks/auth.store.mock";
import { mockToken, principal } from "$tests/mocks/sns-projects.mock";
import { mockTableProject } from "$tests/mocks/staking.mock";
import {
  ckBTCTokenBase,
  ckETHTokenBase,
  ckTESTBTCTokenBase,
  createIcpUserToken,
  createUserToken,
  createUserTokenLoading,
} from "$tests/mocks/tokens-page.mock";
import { PortfolioPagePo } from "$tests/page-objects/PortfolioPage.page-object";
import { JestPageObjectElement } from "$tests/page-objects/jest.page-object";
import { setIcpPrice } from "$tests/utils/tickers.test-utils";
import { ICPToken, TokenAmountV2 } from "@dfinity/utils";
import { Principal } from "@icp-sdk/core/principal";
import { render } from "@testing-library/svelte";

describe("Portfolio page", () => {
  const renderPage = ({
    icpToken = undefined,
    nonIcpTokens = [],
    icpTableProject = undefined,
    nonIcpTableProjects = [],
    stakingRewardResult = { loading: true },
  }: {
    icpToken?: UserToken;
    nonIcpTokens?: UserToken[];
    icpTableProject?: TableProject;
    nonIcpTableProjects?: TableProject[];
    stakingRewardResult?: StakingRewardResult;
  } = {}) => {
    const { container } = render(Portfolio, {
      props: {
        icpToken,
        nonIcpTokens,
        icpTableProject,
        nonIcpTableProjects,
        stakingRewardResult,
      },
    });

    return PortfolioPagePo.under(new JestPageObjectElement(container));
  };

  describe("when not logged in", () => {
    const mockIcpToken = createIcpUserToken();
    const mockCkBTCToken = createUserToken(ckBTCTokenBase);
    const mockCkTESTBTCToken = createUserToken(ckTESTBTCTokenBase);
    const mockCkETHToken = createUserToken(ckETHTokenBase);

    const mockTokens = [
      mockIcpToken,
      mockCkBTCToken,
      mockCkTESTBTCToken,
      mockCkETHToken,
    ] as UserTokenData[];

    const tableProject1: TableProject = {
      ...mockTableProject,
      title: "Project 1",
      stakeInUsd: undefined,
      domKey: "/staking/1",
      stake: new UnavailableTokenAmount(mockToken),
    };
    const tableProject2: TableProject = {
      ...mockTableProject,
      title: "Project 2",
      stakeInUsd: undefined,
      domKey: "/staking/2",
      stake: new UnavailableTokenAmount(mockToken),
    };

    const tableProject3: TableProject = {
      ...mockTableProject,
      title: "Project 3",
      stakeInUsd: undefined,
      domKey: "/staking/3",
      stake: new UnavailableTokenAmount(mockToken),
    };

    const mockNonIcpTableProjects: TableProject[] = [
      tableProject1,
      tableProject2,
      tableProject3,
    ];

    beforeEach(() => {
      setNoIdentity();
    });

    it("should display the LoginCard", async () => {
      const po = renderPage();

      expect(await po.getLoginCard().isPresent()).toBe(true);
    });

    it("should display the StartStakingCard", async () => {
      const po = renderPage();

      expect(await po.getStartStakingCard().isPresent()).toBe(true);
    });

    it("should not show TotalAssetsCard", async () => {
      const po = renderPage();

      expect(await po.getTotalAssetsCardPo().isPresent()).toBe(false);
    });

    it("should not show ApyCard", async () => {
      const po = renderPage();

      expect(await po.getApyFallbackCardPo().isPresent()).toBe(false);
    });

    it("should show empty cards for top holdings", async () => {
      const po = renderPage({
        nonIcpTableProjects: mockNonIcpTableProjects,
        nonIcpTokens: mockTokens,
      });

      const heldTokensCardPo = po.getHeldRestTokensCardPo();
      const stakedTokensCardPo = po.getStakedRestTokensCardPo();

      expect(await po.getNoHeldIcpCardPo().isPresent()).toBe(true);
      expect(await po.getNoStakedIcpCardPo().isPresent()).toBe(true);

      expect(await heldTokensCardPo.isPresent()).toBe(false);
      expect(await stakedTokensCardPo.isPresent()).toBe(false);
    });

    it("should not show any loading state", async () => {
      const po = renderPage({
        nonIcpTableProjects: mockNonIcpTableProjects,
        nonIcpTokens: mockTokens,
      });

      expect(await po.getTotalAssetsCardPo().hasSpinner()).toEqual(false);
      expect(await po.getHeldTokensSkeletonCard().isPresent()).toEqual(false);
      expect(await po.getStakedTokensSkeletonCard().isPresent()).toEqual(false);
    });
  });

  describe("when logged in", () => {
    const icpToken = createIcpUserToken();
    const token1 = createUserToken({
      balanceInUsd: 100,
      universeId: principal(1),
      title: "Token1",
      balance: TokenAmountV2.fromUlps({
        amount: 2160000000n,
        token: mockToken,
      }),
    });
    const token2 = createUserToken({
      balanceInUsd: 200,
      universeId: principal(2),
      title: "Token2",
      balance: TokenAmountV2.fromUlps({
        amount: 2160000000n,
        token: mockToken,
      }),
    });
    const token3 = createUserToken({
      balanceInUsd: 300,
      universeId: principal(3),
      title: "Token3",
      balance: TokenAmountV2.fromUlps({
        amount: 2160000000n,
        token: mockToken,
      }),
    });
    const token4 = createUserToken({
      balanceInUsd: 400,
      universeId: principal(4),
      title: "Token4",
      balance: TokenAmountV2.fromUlps({
        amount: 2160000000n,
        token: mockToken,
      }),
    });
    const token5 = createUserToken({
      balanceInUsd: 500,
      universeId: principal(5),
      title: "Token5",
      balance: TokenAmountV2.fromUlps({
        amount: 2160000000n,
        token: mockToken,
      }),
    });

    const icpProject: TableProject = {
      ...mockTableProject,
      stakeInUsd: 100,
      domKey: "/staking/icp",
      stake: TokenAmountV2.fromUlps({
        amount: 1000_000n,
        token: ICPToken,
      }),
      availableMaturity: 1_000_000_000n,
      stakedMaturity: 1_000_000_000n,
    };
    const tableProject1: TableProject = {
      ...mockTableProject,
      title: "Project 1",
      stakeInUsd: 200,
      domKey: "/staking/1",
      universeId: principal(1).toText(),
      stake: TokenAmountV2.fromUlps({
        amount: 1000_000n,
        token: mockToken,
      }),
    };
    const tableProject2: TableProject = {
      ...mockTableProject,
      title: "Project 2",
      stakeInUsd: 300,
      domKey: "/staking/2",

      universeId: principal(2).toText(),
      stake: TokenAmountV2.fromUlps({
        amount: 1000_000n,
        token: mockToken,
      }),
    };
    const tableProject3: TableProject = {
      ...mockTableProject,
      title: "Project 3",
      stakeInUsd: 400,
      domKey: "/staking/3",
      universeId: principal(3).toText(),
      availableMaturity: 100_000_000n,
      stake: TokenAmountV2.fromUlps({
        amount: 2000_000n,
        token: mockToken,
      }),
    };

    beforeEach(() => {
      resetIdentity();

      setIcpPrice(10);
    });

    it("should not display the LoginCard when the user is logged in", async () => {
      const po = renderPage();

      expect(await po.getLoginCard().isPresent()).toBe(false);
    });

    it("should not display the StartStakingCard when the user is logged in", async () => {
      const po = renderPage();

      expect(await po.getStartStakingCard().isPresent()).toBe(false);
    });

    describe("NoHeldTokensCard", () => {
      it("should display the card when the tokens accounts balance is zero", async () => {
        const po = renderPage({
          // we need some non-ICP neurons, otherwise both rest-tables are hidden
          nonIcpTableProjects: [tableProject1, tableProject2, tableProject3],
        });

        // await runResolvedPromises();

        // console.log(await po.root.innerHtmlForDebugging());

        expect(await po.getNoHeldTokensCard().isPresent()).toBe(true);
        expect(await po.getHeldRestTokensCardPo().isPresent()).toBe(false);
        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$900.00"
        );
      });

      it("should display the card when only an abandoned project has a balance", async () => {
        const abandonedToken = createUserToken({
          universeId: Principal.fromText(abandonedProjectsCanisterId[0]),
          balanceInUsd: 2,
        });
        const po = renderPage({
          nonIcpTokens: [abandonedToken],
          nonIcpTableProjects: [tableProject1],
        });

        expect(await po.getNoHeldTokensCard().isPresent()).toBe(true);
        expect(await po.getHeldRestTokensCardPo().isPresent()).toBe(false);
      });

      it("should not display the card when the tokens accounts balance is not zero", async () => {
        const token = createUserToken({
          universeId: principal(1),
          balanceInUsd: 2,
        });
        const po = renderPage({ nonIcpTokens: [token] });

        expect(await po.getNoHeldTokensCard().isPresent()).toBe(false);
        expect(await po.getHeldRestTokensCardPo().isPresent()).toBe(true);
        expect(await po.getHeldRestTokensCardPo().hasUnpricedTokensNote()).toBe(
          false
        );
        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$2.00"
        );
      });
    });

    describe("HeldTokensCard", () => {
      it("should display ICP related cards even when there is no ICP is yet available/staked", async () => {
        const po = renderPage({
          icpToken: undefined,
          icpTableProject: undefined,
          nonIcpTableProjects: [tableProject1],
          nonIcpTokens: [token1],
        });

        expect(await po.getHeldIcpSkeletonCard().isPresent()).toBe(true);
        expect(await po.getNoStakedIcpCardPo().isPresent()).toBe(true);
        expect(await po.getHeldRestTokensCardPo().isPresent()).toBe(true);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toBe(true);
      });

      it("should not display held rest tokens cards when neither rest tokens nor neurons are present.", async () => {
        const po = renderPage({
          icpToken: icpToken,
          icpTableProject: icpProject,
          nonIcpTokens: [],
          nonIcpTableProjects: [],
        });

        expect(await po.getHeldICPCardPo().isPresent()).toBe(true);
        expect(await po.getStakedICPCardPo().isPresent()).toBe(true);
        expect(await po.getHeldRestTokensCardPo().isPresent()).toBe(false);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toBe(false);
      });

      it("should display held rest tokens card when no rest token but rest neurons available", async () => {
        const po = renderPage({
          icpToken: icpToken,
          icpTableProject: icpProject,
          nonIcpTokens: [],
          nonIcpTableProjects: [tableProject1],
        });

        expect(await po.getHeldICPCardPo().isPresent()).toBe(true);
        expect(await po.getStakedICPCardPo().isPresent()).toBe(true);
        expect(await po.getNoHeldTokensCard().isPresent()).toBe(true);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toBe(true);
      });

      it("should display rest tokens staking card when no rest token staked but rest token balance", async () => {
        const po = renderPage({
          icpToken: icpToken,
          icpTableProject: icpProject,
          nonIcpTokens: [token1],
          nonIcpTableProjects: [],
        });

        expect(await po.getHeldICPCardPo().isPresent()).toBe(true);
        expect(await po.getStakedICPCardPo().isPresent()).toBe(true);
        expect(await po.getHeldRestTokensCardPo().isPresent()).toBe(true);
        expect(await po.getNoStakedTokensCardPo().isPresent()).toBe(true);
      });

      it("should display the top three tokens by balanceInUsd", async () => {
        const po = renderPage({
          icpToken: icpToken,
          nonIcpTokens: [token1, token2, token3, token4, token5],
        });
        const tokensCardPo = po.getHeldRestTokensCardPo();

        const titles = await tokensCardPo.getHeldTokensTitles();
        const usdBalances = await tokensCardPo.getHeldTokensBalanceInUsd();
        const nativeBalances =
          await tokensCardPo.getHeldTokensBalanceInNativeCurrency();

        expect(await po.getNoHeldTokensCard().isPresent()).toBe(false);

        expect(titles.length).toBe(3);
        expect(titles).toEqual(["Token5", "Token4", "Token3"]);

        expect(usdBalances.length).toBe(3);
        expect(usdBalances).toEqual(["$500.00", "$400.00", "$300.00"]);

        expect(nativeBalances.length).toBe(3);
        expect(nativeBalances).toEqual(["21.60 TET", "21.60 TET", "21.60 TET"]);

        expect(await tokensCardPo.getInfoRow().isPresent()).toBe(false);
      });

      it("should display the information row when less then three tokens and desktop", async () => {
        vi.spyOn(isDesktopViewportStore, "subscribe").mockImplementation(
          (fn) => {
            fn(true);
            return () => {};
          }
        );

        const po = renderPage({
          icpToken: icpToken,
          nonIcpTokens: [token2, token3],
        });
        const tokensCardPo = po.getHeldRestTokensCardPo();

        const titles = await tokensCardPo.getHeldTokensTitles();
        const usdBalances = await tokensCardPo.getHeldTokensBalanceInUsd();
        const nativeBalances =
          await tokensCardPo.getHeldTokensBalanceInNativeCurrency();

        expect(await po.getNoHeldTokensCard().isPresent()).toBe(false);

        expect(titles.length).toBe(2);
        expect(titles).toEqual(["Token3", "Token2"]);

        expect(usdBalances.length).toBe(2);
        expect(usdBalances).toEqual(["$300.00", "$200.00"]);

        expect(nativeBalances.length).toBe(2);
        expect(nativeBalances).toEqual(["21.60 TET", "21.60 TET"]);

        expect(await tokensCardPo.getInfoRow().isPresent()).toBe(false);
      });

      it("should display tokens without a USD price after the priced tokens and without a USD value", async () => {
        const unpricedToken = createUserToken({
          balanceInUsd: undefined,
          universeId: principal(6),
          title: "Unpriced",
          balance: TokenAmountV2.fromUlps({
            amount: 2160000000n,
            token: mockToken,
          }),
        });
        const po = renderPage({
          icpToken: icpToken,
          nonIcpTokens: [unpricedToken, token2],
        });
        const tokensCardPo = po.getHeldRestTokensCardPo();
        const rows = await tokensCardPo.getRows();

        expect(await tokensCardPo.getHeldTokensTitles()).toEqual([
          "Token2",
          "Unpriced",
        ]);
        expect(await rows[0].hasHeldTokenBalanceInUsd()).toBe(true);
        expect(await rows[1].hasHeldTokenBalanceInUsd()).toBe(false);
        expect(await rows[1].getHeldTokenBalanceInNativeCurrency()).toBe(
          "21.60 TET"
        );
        expect(await tokensCardPo.getAmount()).toBe("$200.00");
        expect(await tokensCardPo.getUnpricedTokensNote()).toBe(
          "This total includes only tokens with a USD price."
        );
      });

      it("should not display a card total if no token in the card has a USD price", async () => {
        const unpricedToken = createUserToken({
          balanceInUsd: undefined,
          universeId: principal(6),
          title: "Unpriced",
          balance: TokenAmountV2.fromUlps({
            amount: 2160000000n,
            token: mockToken,
          }),
        });
        const po = renderPage({
          icpToken: icpToken,
          nonIcpTokens: [unpricedToken],
        });
        const tokensCardPo = po.getHeldRestTokensCardPo();

        expect(await tokensCardPo.getHeldTokensTitles()).toEqual(["Unpriced"]);
        expect(await tokensCardPo.hasAmount()).toBe(false);
        expect(await tokensCardPo.hasUnpricedTokensNote()).toBe(false);
      });
    });

    describe("StakedTokensCard", () => {
      it("should display the stake of a project without a USD price instead of a USD value", async () => {
        const unpricedProject: TableProject = {
          ...tableProject1,
          title: "Unpriced",
          stakeInUsd: undefined,
        };
        const po = renderPage({
          icpTableProject: icpProject,
          nonIcpTableProjects: [unpricedProject, tableProject2],
        });
        const stakedTokensCardPo = po.getStakedRestTokensCardPo();
        const rows = await stakedTokensCardPo.getRows();

        expect(await stakedTokensCardPo.getStakedTokensTitle()).toEqual([
          "Project 2",
          "Unpriced",
        ]);
        expect(await rows[0].hasStakedTokenStakeInUsd()).toBe(true);
        expect(await rows[1].hasStakedTokenStakeInUsd()).toBe(false);
        expect(await rows[1].getStakedTokenStakeInNativeCurrency()).toBe(
          "0.01 TET"
        );
      });

      it("should display the top staked tokens by staked balance in Usd", async () => {
        const po = renderPage({
          icpTableProject: icpProject,
          nonIcpTableProjects: [tableProject1, tableProject2, tableProject3],
        });
        const stakedTokensCardPo = po.getStakedRestTokensCardPo();

        const titles = await stakedTokensCardPo.getStakedTokensTitle();
        const stakesInUsd =
          await stakedTokensCardPo.getStakedTokensStakeInUsd();
        const stakesInNativeCurrency =
          await stakedTokensCardPo.getStakedTokensStakeInNativeCurrency();

        expect(await po.getNoStakedTokensCardPo().isPresent()).toBe(false);

        expect(titles.length).toBe(3);
        expect(titles).toEqual(["Project 3", "Project 2", "Project 1"]);

        expect(stakesInUsd.length).toBe(3);
        expect(stakesInUsd).toEqual(["$400.00", "$300.00", "$200.00"]);

        expect(stakesInNativeCurrency.length).toBe(3);
        expect(stakesInNativeCurrency).toEqual([
          "0.02 TET",
          "0.01 TET",
          "0.01 TET",
        ]);

        expect(await stakedTokensCardPo.getInfoRow().isPresent()).toBe(false);
      });

      it("should display the information row when the staked tokens card has less items than the held tokens card", async () => {
        vi.spyOn(isDesktopViewportStore, "subscribe").mockImplementation(
          (fn) => {
            fn(true);
            return () => {};
          }
        );
        const po = renderPage({
          icpTableProject: icpProject,
          nonIcpTableProjects: [tableProject2, tableProject3],
          nonIcpTokens: [icpToken, token2, token3, token4],
        });
        const stakedTokensCardPo = po.getStakedRestTokensCardPo();

        const titles = await stakedTokensCardPo.getStakedTokensTitle();
        const stakesInUsd =
          await stakedTokensCardPo.getStakedTokensStakeInUsd();
        const stakesInNativeCurrency =
          await stakedTokensCardPo.getStakedTokensStakeInNativeCurrency();

        expect(await po.getNoStakedTokensCardPo().isPresent()).toBe(false);

        expect(titles.length).toBe(2);
        expect(titles).toEqual(["Project 3", "Project 2"]);

        expect(stakesInUsd.length).toBe(2);
        expect(stakesInUsd).toEqual(["$400.00", "$300.00"]);

        expect(stakesInNativeCurrency.length).toBe(2);
        expect(stakesInNativeCurrency).toEqual(["0.02 TET", "0.01 TET"]);

        expect(await stakedTokensCardPo.getInfoRow().isPresent()).toBe(true);
      });
    });

    describe("NoStakedTokensCard", () => {
      it("should display the card when the total balance is zero", async () => {
        const po = renderPage();

        expect(await po.getNoStakedIcpCardPo().isPresent()).toBe(true);
        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$0.00"
        );
      });

      it("should display the card when only an abandoned project has a stake", async () => {
        const token = createUserToken({
          universeId: principal(1),
          balanceInUsd: 2,
        });
        const abandonedProject: TableProject = {
          ...tableProject1,
          universeId: abandonedProjectsCanisterId[0],
        };
        const po = renderPage({
          nonIcpTokens: [token],
          nonIcpTableProjects: [abandonedProject],
        });

        expect(await po.getNoStakedTokensCardPo().isPresent()).toBe(true);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toBe(false);
      });

      it("should not display the card when the neurons accounts balance is not zero", async () => {
        const tableProject: TableProject = {
          ...mockTableProject,
          stakeInUsd: 2,
        };
        const po = renderPage({
          icpTableProject: tableProject,
          nonIcpTableProjects: [tableProject1],
        });

        expect(await po.getNoStakedTokensCardPo().isPresent()).toBe(false);
        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$202.00"
        );
      });

      it("should display a primary action when the neurons accounts balance is zero and the tokens balance is not zero", async () => {
        const token = createUserToken({
          universeId: principal(1),
          balanceInUsd: 2,
        });
        const po = renderPage({ nonIcpTokens: [token] });

        expect(await po.getNoStakedTokensCardPo().isPresent()).toBe(true);
        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$2.00"
        );
      });

      it("should not display a primary action when the neurons accounts balance is zero and the tokens balance is also zero", async () => {
        const po = renderPage();

        expect(await po.getNoStakedIcpCardPo().isPresent()).toBe(true);
        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$0.00"
        );
      });

      it("should not display a primary action when the staked tokens card loads before the held tokens card", async () => {
        const loadingToken = createUserTokenLoading({});

        const po = renderPage({
          nonIcpTokens: [loadingToken],
          nonIcpTableProjects: [],
        });

        expect(await po.getNoStakedIcpCardPo().isPresent()).toEqual(true);
      });
    });

    describe("TotalAssetsCard", () => {
      it("should display total assets", async () => {
        const po = renderPage({
          nonIcpTokens: [token1, token2],
          nonIcpTableProjects: [icpProject, tableProject1],
        });

        // There are two tokens with a balance of 100$ and 200$, and two projects with a staked balance of 100$ and 200$ -> 600$
        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$600.00"
        );
        // 1ICP == 10$
        expect(await po.getTotalAssetsCardPo().getSecondaryAmount()).toBe(
          "60.00 ICP"
        );
        expect(
          await po.getTotalAssetsCardPo().getTotalsTooltipIconPo().isPresent()
        ).toBe(false);
      });

      it("should ignore held tokens with unknown balance in USD and display tooltip", async () => {
        const tokenNoBalance = createUserToken({
          balanceInUsd: undefined,
        });
        const po = renderPage({
          nonIcpTokens: [token1, token2, tokenNoBalance],
        });

        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$300.00"
        );
        expect(await po.getTotalAssetsCardPo().getSecondaryAmount()).toBe(
          "30.00 ICP"
        );
        expect(
          await po.getTotalAssetsCardPo().getTotalsTooltipIconPo().isPresent()
        ).toBe(true);
      });

      it("should ignore staked tokens with unknown balance in USD and display tooltip", async () => {
        const projectNoBalance: TableProject = {
          ...mockTableProject,
          stakeInUsd: undefined,
        };
        const po = renderPage({
          nonIcpTableProjects: [tableProject1, tableProject2, projectNoBalance],
        });

        expect(await po.getTotalAssetsCardPo().getPrimaryAmount()).toBe(
          "$500.00"
        );
        expect(await po.getTotalAssetsCardPo().getSecondaryAmount()).toBe(
          "50.00 ICP"
        );
        expect(
          await po.getTotalAssetsCardPo().getTotalsTooltipIconPo().isPresent()
        ).toBe(true);
      });
    });

    describe("ApyCard", () => {
      it("should show fallback Apy card while data loads", async () => {
        const po = renderPage({
          stakingRewardResult: {
            loading: true,
          },
        });

        expect(await po.getApyCardPo().isPresent()).toBe(false);
        expect(await po.getApyFallbackCardPo().isPresent()).toBe(true);
        expect(
          await po.getApyFallbackCardPo().getLoadingContent().isPresent()
        ).toBe(true);
        expect(
          await po.getApyFallbackCardPo().getErrorContent().isPresent()
        ).toBe(false);
      });

      it("should show fallback Apy card with an error when calculation fails", async () => {
        const po = renderPage({
          stakingRewardResult: {
            loading: false,
            error: "Failed to load data",
          },
        });

        expect(await po.getApyCardPo().isPresent()).toBe(false);
        expect(await po.getApyFallbackCardPo().isPresent()).toBe(true);
        expect(
          await po.getApyFallbackCardPo().getLoadingContent().isPresent()
        ).toBe(false);
        expect(
          await po.getApyFallbackCardPo().getErrorContent().isPresent()
        ).toBe(true);
      });

      it("should show Apy card with all information", async () => {
        const po = renderPage({
          nonIcpTokens: [token1, token2],
          nonIcpTableProjects: [icpProject, tableProject1],
          stakingRewardResult: {
            loading: false,
            apy: new Map(),
            rewardBalanceUSD: 10,
            rewardEstimateWeekUSD: 1,
            stakingPower: 0.1,
            stakingPowerUSD: 100,
            icpOnly: {
              maturityBalance: 1,
              maturityEstimateWeek: 1,
              stakingPower: 0.1,
            },
          },
        });

        expect(await po.getApyFallbackCardPo().isPresent()).toBe(false);
        expect(await po.getApyCardPo().isPresent()).toBe(true);
        expect(await po.getApyCardPo().getRewardAmount()).toBe("1.00");
        expect(await po.getApyCardPo().getProjectionAmount()).toBe("1.000");
        expect(await po.getApyCardPo().getStakingPowerPercentage()).toBe(
          "10.00%"
        );
      });
    });

    describe("Loading States", () => {
      const loadingToken = createUserTokenLoading({});
      const loadingProject: TableProject = {
        ...mockTableProject,
        isStakeLoading: true,
      };

      const loadedToken = createUserToken({
        balanceInUsd: 100,
        universeId: principal(1),
      });

      const loadedProject: TableProject = {
        ...mockTableProject,
        stakeInUsd: 100,
        isStakeLoading: false,
      };

      it("should show the inital loading state - both tokens and projects loading", async () => {
        const po = renderPage({
          nonIcpTokens: [loadingToken],
          nonIcpTableProjects: [loadingProject],
        });

        expect(await po.getTotalAssetsCardPo().hasSpinner()).toEqual(true);
        expect(await po.getHeldTokensSkeletonCard().isPresent()).toEqual(true);
        expect(await po.getStakedTokensSkeletonCard().isPresent()).toEqual(
          true
        );
        expect(await po.getHeldRestTokensCardPo().isPresent()).toEqual(false);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toEqual(false);
      });

      it("should show a partial loading state - tokens loaded, projects still loading", async () => {
        const po = renderPage({
          nonIcpTokens: [loadedToken],
          nonIcpTableProjects: [loadingProject],
        });

        expect(await po.getTotalAssetsCardPo().hasSpinner()).toEqual(true);
        expect(await po.getHeldTokensSkeletonCard().isPresent()).toEqual(false);
        expect(await po.getStakedTokensSkeletonCard().isPresent()).toEqual(
          true
        );
        expect(await po.getHeldRestTokensCardPo().isPresent()).toEqual(true);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toEqual(false);
      });

      it("should show a partial loading state - projects loaded, tokens still loading", async () => {
        const po = renderPage({
          nonIcpTokens: [loadingToken],
          nonIcpTableProjects: [loadedProject],
        });

        expect(await po.getTotalAssetsCardPo().hasSpinner()).toEqual(true);
        expect(await po.getHeldTokensSkeletonCard().isPresent()).toEqual(true);
        expect(await po.getStakedTokensSkeletonCard().isPresent()).toEqual(
          false
        );
        expect(await po.getHeldRestTokensCardPo().isPresent()).toEqual(false);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toEqual(true);
      });

      it("should show a fully loaded state - both tokens and projects loaded", async () => {
        const po = renderPage({
          nonIcpTokens: [loadedToken],
          nonIcpTableProjects: [loadedProject],
        });

        expect(await po.getTotalAssetsCardPo().hasSpinner()).toEqual(false);
        expect(await po.getHeldTokensSkeletonCard().isPresent()).toEqual(false);
        expect(await po.getStakedTokensSkeletonCard().isPresent()).toEqual(
          false
        );
        expect(await po.getHeldRestTokensCardPo().isPresent()).toEqual(true);
        expect(await po.getStakedRestTokensCardPo().isPresent()).toEqual(true);
      });
    });
  });
});
