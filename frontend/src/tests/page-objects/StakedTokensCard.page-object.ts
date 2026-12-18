import { MaturityWithTooltipPo } from "$tests/page-objects/MaturityWithTooltip.page-object";
import { BasePageObject } from "$tests/page-objects/base.page-object";
import type { PageObjectElement } from "$tests/types/page-object.types";
import { nonNullish } from "@dfinity/utils";

class StakedTokensCardRowPo extends BasePageObject {
  private static readonly TID = "staked-tokens-card-row";

  static async allUnder(
    element: PageObjectElement
  ): Promise<StakedTokensCardRowPo[]> {
    const rows = await element.allByTestId(StakedTokensCardRowPo.TID);
    return rows.map((el) => new StakedTokensCardRowPo(el));
  }

  getRowTag(): Promise<string> {
    return this.root.getTagName();
  }

  getRowHref(): Promise<string> {
    return this.root.getAttribute("href");
  }

  getStakedTokenTitle(): Promise<string> {
    return this.getText("title");
  }

  async getStakedTokenMaturity(): Promise<string> {
    const maturityWithTooltipPo = MaturityWithTooltipPo.under(this.root);
    const totalMaturity = await maturityWithTooltipPo.getTotalMaturity();

    if (nonNullish(totalMaturity)) return totalMaturity;
    return this.getText("maturity");
  }

  async getStakedTokenApy(): Promise<string> {
    return await this.getText("apy");
  }

  getStakedTokenStakeInUsd(): Promise<string> {
    return this.getText("stake-in-usd");
  }

  hasStakedTokenStakeInUsd(): Promise<boolean> {
    return this.isPresent("stake-in-usd");
  }

  getStakedTokenStakeInNativeCurrency(): Promise<string> {
    return this.getTextWithCollapsedWhitespaces("stake-in-native");
  }

  getStakedTokenStakeInUsdAriaLabel(): Promise<string | null> {
    return this.getElement("stake-in-usd").getAttribute("aria-label");
  }

  getStakedTokenStakeInNativeCurrencyAriaLabel(): Promise<string | null> {
    return this.getElement("stake-in-native").getAttribute("aria-label");
  }
}

export class StakedTokensCardPo extends BasePageObject {
  private static readonly TID = "staked-tokens-card";

  static under({
    element,
    testId,
  }: {
    element: PageObjectElement;
    testId?: string;
  }): StakedTokensCardPo {
    return new StakedTokensCardPo(
      element.byTestId(testId ?? StakedTokensCardPo.TID)
    );
  }

  async getRows(): Promise<StakedTokensCardRowPo[]> {
    return StakedTokensCardRowPo.allUnder(this.root);
  }

  getAmount(): Promise<string> {
    return this.getText("amount");
  }

  getAmountAriaLabel(): Promise<string | null> {
    return this.getElement("amount").getAttribute("aria-label");
  }

  getInfoRow(): PageObjectElement {
    return this.getElement("info-row");
  }

  getLinkRow(): PageObjectElement {
    return this.getElement("link-row");
  }

  async getStakedTokensTitle(): Promise<string[]> {
    const rowsPos = await this.getRows();
    return Promise.all(rowsPos.map((po) => po.getStakedTokenTitle()));
  }

  async getStakedTokensMaturity(): Promise<string[]> {
    const rows = await this.getRows();
    return (
      await Promise.all(rows.map((row) => row.getStakedTokenMaturity()))
    ).filter(nonNullish);
  }

  async getStakedTokensApy(): Promise<string[]> {
    const rows = await this.getRows();
    return (await Promise.all(rows.map((row) => row.getStakedTokenApy())))
      .filter(nonNullish)
      .map((t) => t.trim());
  }

  async getStakedTokensStakeInUsd(): Promise<string[]> {
    const rows = await this.getRows();
    return Promise.all(rows.map((row) => row.getStakedTokenStakeInUsd()));
  }

  async getStakedTokensStakeInNativeCurrency(): Promise<string[]> {
    const rows = await this.getRows();
    return Promise.all(
      rows.map((row) => row.getStakedTokenStakeInNativeCurrency())
    );
  }

  async getStakedTokensStakeInUsdAriaLabels(): Promise<(string | null)[]> {
    const rows = await this.getRows();
    return Promise.all(
      rows.map((row) => row.getStakedTokenStakeInUsdAriaLabel())
    );
  }

  async getStakedTokensStakeInNativeCurrencyAriaLabels(): Promise<
    (string | null)[]
  > {
    const rows = await this.getRows();
    return Promise.all(
      rows.map((row) => row.getStakedTokenStakeInNativeCurrencyAriaLabel())
    );
  }

  async getRowsTags(): Promise<string[]> {
    const rows = await this.getRows();
    return Promise.all(rows.map((row) => row.getRowTag()));
  }

  async getRowsHref(): Promise<string[]> {
    const rows = await this.getRows();
    return Promise.all(rows.map((row) => row.getRowHref()));
  }
}
