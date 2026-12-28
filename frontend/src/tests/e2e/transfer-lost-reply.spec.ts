import { AppPo } from "$tests/page-objects/App.page-object";
import { PlaywrightPageObjectElement } from "$tests/page-objects/playwright.page-object";
import {
  disableCssAnimations,
  localCanisterId,
  signInWithNewUser,
  step,
} from "$tests/utils/e2e.test-utils";
import {
  AccountIdentifier,
  IcpLedgerCanister,
} from "@icp-sdk/canisters/ledger/icp";
import { IcrcLedgerCanister } from "@icp-sdk/canisters/ledger/icrc";
import { SnsRootCanister } from "@icp-sdk/canisters/sns";
import { HttpAgent } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { expect, test, type Page } from "@playwright/test";

const ICP_LEDGER_CANISTER_ID = "ryjl3-tyaaa-aaaaa-aaaba-cai";
const E8S = 100_000_000n;
// ckRED has 7 decimals.
const CKRED_UNIT = 10_000_000n;

// The anonymous agent reads the balances. It also mints ckRED, because the
// anonymous principal is the minting account of ckRED.
const createAgent = () =>
  HttpAgent.create({ host: "http://localhost:8080", shouldFetchRootKey: true });

const randomPrincipal = (): Principal =>
  Principal.fromUint8Array(crypto.getRandomValues(new Uint8Array(29)));

// The ledger gets each call, but the page never gets the reply, also for the
// retries of the agent. This is a transfer that executed with a lost reply.
const dropLedgerReplies = async ({
  page,
  ledgerCanisterId,
}: {
  page: Page;
  ledgerCanisterId: string;
}) => {
  let dropping = true;
  let dropped = 0;
  await page.route(
    new RegExp(`/api/v\\d+/canister/${ledgerCanisterId}/call$`),
    async (route) => {
      if (!dropping) {
        return route.continue();
      }
      await route.fetch();
      dropped++;
      return route.abort("connectionreset");
    }
  );
  return {
    stop: () => {
      dropping = false;
    },
    dropped: () => dropped,
  };
};

// Closes the toasts one by one. A toast can appear while others close, and a
// closing toast stays in the page for a moment.
const closeToasts = async (page: Page) => {
  const toasts = page.locator('[data-tid="toast-component"]');
  for (let i = 0; i < 20 && (await toasts.count()) > 0; i++) {
    await toasts
      .first()
      .locator('[data-tid="close-button"]')
      .click({ timeout: 2_000 })
      .catch(() => undefined);
    await page.waitForTimeout(500);
  }
  expect(await toasts.count()).toBe(0);
};

// Sends the same transfer three times: with a lost reply, again, and once more.
const expectOnePaymentForTheRetry = async ({
  page,
  ledgerCanisterId,
  send,
  recipientBalance,
  unit,
}: {
  page: Page;
  ledgerCanisterId: string;
  send: () => Promise<void>;
  recipientBalance: () => Promise<bigint>;
  unit: bigint;
}) => {
  const toastsPo = new AppPo(
    PlaywrightPageObjectElement.fromPage(page)
  ).getToastsPo();
  const lostReplies = await dropLedgerReplies({ page, ledgerCanisterId });

  step("Send 1 token and lose the reply");
  await send();
  expect(lostReplies.dropped()).toBeGreaterThan(0);
  expect(await toastsPo.getMessages()).toContainEqual(
    expect.stringContaining("We could not confirm this transaction")
  );
  lostReplies.stop();
  await expect.poll(recipientBalance).toBe(1n * unit);

  step("Send the same transfer again");
  await closeToasts(page);
  await send();
  expect(await toastsPo.getMessages()).toContainEqual(
    expect.stringContaining("This transaction already went through")
  );
  expect(await recipientBalance()).toBe(1n * unit);

  step("Send the same transfer once more");
  await closeToasts(page);
  await send();
  await expect.poll(recipientBalance).toBe(2n * unit);
};

for (const destinationFormat of ["ICRC-1", "account identifier"] as const) {
  test(`Test a lost ICP transfer reply to an ${destinationFormat} address`, async ({
    page,
    context,
  }) => {
    await page.goto("/tokens");
    await disableCssAnimations(page);
    await signInWithNewUser({ page, context });

    const appPo = new AppPo(PlaywrightPageObjectElement.fromPage(page));
    await appPo.getIcpTokens(20);
    await appPo.goToNnsMainAccountWallet();

    const recipient = randomPrincipal();
    const destinationAddress =
      destinationFormat === "ICRC-1"
        ? recipient.toText()
        : AccountIdentifier.fromPrincipal({ principal: recipient }).toHex();
    const ledger = IcpLedgerCanister.create({
      agent: await createAgent(),
      canisterId: Principal.fromText(ICP_LEDGER_CANISTER_ID),
    });

    await expectOnePaymentForTheRetry({
      page,
      ledgerCanisterId: ICP_LEDGER_CANISTER_ID,
      send: () =>
        appPo
          .getWalletPo()
          .getNnsWalletPo()
          .transferToAddress({ destinationAddress, amount: 1 }),
      recipientBalance: () =>
        ledger.accountBalance({
          accountIdentifier: AccountIdentifier.fromPrincipal({
            principal: recipient,
          }),
          certified: true,
        }),
      unit: E8S,
    });
  });
}

test("Test a lost ICRC token transfer reply", async ({ page, context }) => {
  const ckRedLedgerCanisterId = await localCanisterId("ckred_ledger");
  const ckRedIndexCanisterId = await localCanisterId("ckred_index");

  await page.goto("/tokens");
  await disableCssAnimations(page);
  await signInWithNewUser({ page, context });

  const appPo = new AppPo(PlaywrightPageObjectElement.fromPage(page));

  step("Import ckRED");
  const tokensPagePo = appPo.getTokensPo().getTokensPagePo();
  await tokensPagePo.getSettingsButtonPo().click();
  await tokensPagePo.getImportTokenButtonPo().waitFor();
  await tokensPagePo.getImportTokenButtonPo().click();
  const importTokenModalPo = tokensPagePo.getImportTokenModalPo();
  const formPo = importTokenModalPo.getImportTokenFormPo();
  await importTokenModalPo.waitFor();
  await formPo.getLedgerCanisterInputPo().typeText(ckRedLedgerCanisterId);
  await formPo.getIndexCanisterInputPo().typeText(ckRedIndexCanisterId);
  await formPo.getSubmitButtonPo().click();
  const reviewPo = importTokenModalPo.getImportTokenReviewPo();
  await reviewPo.waitFor();
  await reviewPo.getConfirmButtonPo().click();

  const icrcWalletPo = appPo.getWalletPo().getIcrcWalletPo();
  await icrcWalletPo.waitFor();
  const owner = Principal.fromText(
    await icrcWalletPo.getWalletPageHeaderPo().getWalletAddress()
  );

  step("Mint 10 ckRED for the user");
  const ledger = IcrcLedgerCanister.create({
    agent: await createAgent(),
    canisterId: Principal.fromText(ckRedLedgerCanisterId),
  });
  await ledger.transfer({
    to: { owner, subaccount: [] },
    amount: 10n * CKRED_UNIT,
  });
  await page.reload({ waitUntil: "load" });
  await icrcWalletPo.waitFor();
  await expect
    .poll(() => icrcWalletPo.getWalletPageHeadingPo().getTitle(), {
      timeout: 30_000,
    })
    .toContain("10.00");

  const recipient = randomPrincipal();
  await expectOnePaymentForTheRetry({
    page,
    ledgerCanisterId: ckRedLedgerCanisterId,
    send: async () => {
      await icrcWalletPo.getWalletFooterPo().clickSendButton();
      const modal = appPo.getWalletPo().getIcrcTokenTransactionModalPo();
      await modal.transferToAddress({
        destinationAddress: recipient.toText(),
        amount: 1,
      });
      await modal.waitForAbsent();
    },
    recipientBalance: () =>
      ledger.balance({ owner: recipient, certified: true }),
    unit: CKRED_UNIT,
  });
});

test("Test a lost SNS ledger reply for a stake and a top-up", async ({
  page,
  context,
}) => {
  await page.goto("/tokens");
  await disableCssAnimations(page);
  await signInWithNewUser({ page, context });

  const appPo = new AppPo(PlaywrightPageObjectElement.fromPage(page));
  // "Alfa Centauri" is the test SNS project configured with a faucet.
  const projectName = "Alfa Centauri";

  step("Get SNS tokens");
  await appPo.getSnsTokens({ amount: 20, name: projectName });
  const snsRow = await appPo
    .getTokensPo()
    .getTokensPagePo()
    .getSnsTokensTable()
    .getRowByName(projectName);
  await snsRow.click();
  const walletPo = appPo.getWalletPo().getSnsWalletPo();
  await walletPo.waitFor();
  const owner = Principal.fromText(
    await walletPo.getWalletPageHeaderPo().getWalletAddress()
  );
  const rootCanisterId = new URL(page.url()).searchParams.get("u") ?? "";
  const agent = await createAgent();
  const { ledger: ledgerIds } = await SnsRootCanister.create({
    agent,
    canisterId: Principal.fromText(rootCanisterId),
  }).listSnsCanisters({ certified: false });
  const ledgerCanisterId = ledgerIds[0] as Principal;
  const ledger = IcrcLedgerCanister.create({
    agent,
    canisterId: ledgerCanisterId,
  });
  const balance = () => ledger.balance({ owner, certified: true });
  const fee = await ledger.transactionFee({ certified: true });
  const initialBalance = await balance();
  const toastsPo = appPo.getToastsPo();

  step("Stake 5 tokens and lose the reply");
  await appPo.goToStaking();
  const stakingPo = appPo.getStakingPo();
  const stake = async () => {
    const row = await stakingPo.getProjectsTablePo().getRowByTitle(projectName);
    await row.getStakeButtonPo().click();
    const modal = stakingPo.getSnsStakeNeuronModalPo();
    await modal.stake(5);
    await modal.waitForAbsent();
  };
  const lostStakeReplies = await dropLedgerReplies({
    page,
    ledgerCanisterId: ledgerCanisterId.toText(),
  });
  await stake();
  expect(lostStakeReplies.dropped()).toBeGreaterThan(0);
  expect(await toastsPo.getMessages()).toContainEqual(
    expect.stringContaining("We could not confirm this transaction")
  );
  lostStakeReplies.stop();
  const balanceAfterStake = initialBalance - 5n * E8S - fee;
  await expect.poll(balance).toBe(balanceAfterStake);

  step("Stake 5 tokens again");
  await closeToasts(page);
  await stake();
  expect(await toastsPo.getMessages()).toContainEqual(
    expect.stringContaining("This transaction already went through")
  );
  expect(await balance()).toBe(balanceAfterStake);

  step("The user has one neuron with 5 tokens");
  const snsNeuronsPo = appPo.getNeuronsPo().getSnsNeuronsPo();
  await snsNeuronsPo.waitForContentLoaded();
  const neuronRows = await snsNeuronsPo
    .getNeuronsTablePo()
    .getNeuronsTableRowPos();
  expect(neuronRows).toHaveLength(1);
  expect(await neuronRows[0].getStakeBalance()).toBe("5.00");

  step("Top up 1 token and lose the reply");
  await closeToasts(page);
  await neuronRows[0].click();
  const neuronDetailPo = appPo.getNeuronDetailPo().getSnsNeuronDetailPo();
  await neuronDetailPo.waitFor();
  const topUp = async () => {
    await neuronDetailPo.increaseStake(1);
    await neuronDetailPo.getIncreaseStakeModalPo().waitForAbsent();
  };
  const lostTopUpReplies = await dropLedgerReplies({
    page,
    ledgerCanisterId: ledgerCanisterId.toText(),
  });
  await topUp();
  expect(lostTopUpReplies.dropped()).toBeGreaterThan(0);
  expect(await toastsPo.getMessages()).toContainEqual(
    expect.stringContaining("We could not confirm this transaction")
  );
  lostTopUpReplies.stop();
  const balanceAfterTopUp = balanceAfterStake - 1n * E8S - fee;
  await expect.poll(balance).toBe(balanceAfterTopUp);

  step("Top up 1 token again");
  await closeToasts(page);
  await topUp();
  expect(await toastsPo.getMessages()).toContainEqual(
    expect.stringContaining("This transaction already went through")
  );
  expect(await balance()).toBe(balanceAfterTopUp);
  await expect.poll(() => neuronDetailPo.getStake()).toBe("6.00");

  step("Top up 1 token once more");
  await closeToasts(page);
  await topUp();
  await expect.poll(balance).toBe(balanceAfterTopUp - 1n * E8S - fee);
  await expect.poll(() => neuronDetailPo.getStake()).toBe("7.00");
});
