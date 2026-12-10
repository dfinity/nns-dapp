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
