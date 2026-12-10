import {
  E8S_PER_ICP,
  ICP_DISPLAYED_DECIMALS,
  ICP_DISPLAYED_HEIGHT_DECIMALS,
} from "$lib/constants/icp.constants";
import type { IcrcTokenMetadata } from "$lib/types/icrc";
import type { TickersData, TickersStoreData } from "$lib/types/tickers";
import type { UserToken } from "$lib/types/tokens-page";
import {
  ICPToken,
  TokenAmount,
  TokenAmountV2,
  isNullish,
  nonNullish,
  type Token,
} from "@dfinity/utils";

const countDecimals = (value: number): number => {
  // "1e-7" -> 0.00000001
  const asText = value.toFixed(10).replace(/0*$/, "");
  const split: string[] = asText.split(".");

  return Math.max(split[1]?.length ?? 0, ICP_DISPLAYED_DECIMALS);
};

/**
 * Truncates the given amount to 8 decimals.
 *
 * This is used to then convert the amount to a string or to a number afterwards.
 */
const ulpsToE8s = ({
  ulps,
  decimals,
}: {
  ulps: bigint;
  decimals: number;
}): bigint => {
  if (decimals === 8) {
    return ulps;
  } else if (decimals < 8) {
    return ulps * 10n ** BigInt(8 - decimals);
  }
  return ulps / 10n ** BigInt(decimals - 8);
};

// Source: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/NumberFormat
type RoundMode =
  | "ceil"
  | "floor"
  | "expand"
  | "trunc"
  | "halfCeil"
  | "halfFloor"
  | "halfExpand"
  | "halfTrunc"
  | "halfEven";

/**
 * Jira L2-666:
 * - If ICP is zero then 0 should be displayed - i.e. without decimals
 * - ICP with round number (12.0) should be displayed 12.00
 * - ICP should be displayed with max. 2 decimals (12.1 → 12.10, 12.12353 → 12.12, 12.00003 → 12.00) in Accounts, but with up to 8 decimals without tailing 0s in transaction details.
 * - However, if ICP value is lower than 0.01 then it should be as it is without tailing 0s up to 8 decimals (e.g., 0.000003 is displayed as 0.000003)
 *
 * Jira GIX-1563:
 * - However, if requested, some amount might be displayed with a fix length of 8 decimals, regardless if leading zero or no leading zero
 */
const formatTokenUlps = ({
  value,
  tokenDecimals,
  defaultDisplayedDecimals,
  maxDisplayedDecimals,
  detailed = false,
  roundingMode,
  extraDetailForSmallAmount = true,
}: {
  value: bigint;
  tokenDecimals: number;
  defaultDisplayedDecimals: number;
  maxDisplayedDecimals: number;
  detailed?: boolean | "height_decimals";
  roundingMode?: RoundMode;
  extraDetailForSmallAmount?: boolean;
}): string => {
  if (value === 0n) {
    return "0";
  }

  const converted = Number(value) / 10 ** tokenDecimals;

  const decimalsForAmount = (): number =>
    converted < 0.01 && extraDetailForSmallAmount
      ? Math.max(countDecimals(converted), defaultDisplayedDecimals)
      : detailed
        ? Math.min(countDecimals(converted), maxDisplayedDecimals)
        : defaultDisplayedDecimals;

  const decimals =
    detailed === "height_decimals" ? maxDisplayedDecimals : decimalsForAmount();

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    // "roundingMode" not present in `NumberFormatOptions`.
    // But it's supported by most modern browsers: https://caniuse.com/mdn-javascript_builtins_intl_numberformat_numberformat_options_roundingmode_parameter
    // eslint-disable-next-line
    // @ts-ignore
    roundingMode,
  })
    .format(converted)
    .replace(/,/g, "'");
};

export const formatTokenE8s = ({
  value,
  detailed = false,
  roundingMode,
  extraDetailForSmallAmount = true,
}: {
  value: bigint;
  detailed?: boolean | "height_decimals";
  roundingMode?: RoundMode;
  extraDetailForSmallAmount?: boolean;
}): string => {
  return formatTokenUlps({
    value,
    tokenDecimals: ICP_DISPLAYED_HEIGHT_DECIMALS,
    defaultDisplayedDecimals: ICP_DISPLAYED_DECIMALS,
    maxDisplayedDecimals: ICP_DISPLAYED_HEIGHT_DECIMALS,
    detailed,
    roundingMode,
    extraDetailForSmallAmount,
  });
};

export const formatTokenV2 = ({
  value,
  detailed = false,
  roundingMode,
  extraDetailForSmallAmount = true,
}: {
  value: TokenAmount | TokenAmountV2;
  detailed?: boolean | "height_decimals";
  roundingMode?: RoundMode;
  extraDetailForSmallAmount?: boolean;
}): string => {
  let ulps;
  if (isNullish(value)) {
    ulps = 0n;
  } else if (value instanceof TokenAmount) {
    ulps = value.toE8s();
  } else {
    ulps = value.toUlps();
  }
  return formatTokenUlps({
    value: ulps,
    tokenDecimals: value.token.decimals,
    defaultDisplayedDecimals: Math.min(
      ICP_DISPLAYED_DECIMALS,
      value.token.decimals
    ),
    maxDisplayedDecimals: Math.min(
      ICP_DISPLAYED_HEIGHT_DECIMALS,
      value.token.decimals
    ),
    detailed,
    roundingMode,
    extraDetailForSmallAmount,
  });
};

export const sumAmounts = (...amounts: bigint[]): bigint =>
  amounts.reduce<bigint>((acc, amount) => acc + amount, 0n);

// To make the fixed transaction fee readable, we do not display it with 8 digits but only till the last digit that is not zero
// e.g. not 0.00010000 but 0.0001
export const formattedTransactionFeeICP = (fee: number | bigint): string =>
  formatTokenE8s({
    value: TokenAmount.fromE8s({
      amount: BigInt(fee),
      token: ICPToken,
    }).toE8s(),
  });

/**
 * Calculates the maximum amount for a transaction.
 *
 * @param {Object} params
 * @param {bigint | undefined} params.balance The balance of the account in E8S.
 * @param {bigint | undefined} params.fee The fee of the transaction in E8S.
 * @param {bigint | undefined}params.maxAmount The maximum amount of the transaction not counting the fees.
 * @returns {number} The maximum amount for the transaction.
 */
export const getMaxTransactionAmount = ({
  balance = 0n,
  fee = 0n,
  maxAmount,
  token,
}: {
  balance?: bigint;
  fee?: bigint;
  maxAmount?: bigint;
  token: Token;
}): number => {
  const maxUserAmount = ulpsToE8s({
    ulps: balance - fee,
    decimals: token.decimals,
  });
  if (maxAmount === undefined) {
    return Math.max(Number(maxUserAmount), 0) / E8S_PER_ICP;
  }
  const maxAmountE8s = ulpsToE8s({ ulps: maxAmount, decimals: token.decimals });
  return (
    Math.min(Number(maxAmountE8s), Math.max(Number(maxUserAmount), 0)) /
    E8S_PER_ICP
  );
};

// `exchangeRate` is the number of 10,000ths of IMF SDR (currency code XDR) that corresponds to 1 ICP.
// This value reflects the current market price of one ICP token.
// https://github.com/dfinity/ic/blob/8132ae34aeba2bf8b913647b85b9918e1cb8721c/rs/nns/cmc/cmc.did#L67
const NUMBER_XDR_PER_ONE_ICP = 10_000;
export const convertIcpToTCycles = ({
  icpNumber,
  exchangeRate,
}: {
  icpNumber: number;
  exchangeRate: bigint;
}): number => icpNumber * (Number(exchangeRate) / NUMBER_XDR_PER_ONE_ICP);

export const convertTCyclesToIcpNumber = ({
  tCycles,
  exchangeRate,
}: {
  tCycles: number;
  exchangeRate: bigint;
}): number => tCycles / (Number(exchangeRate) / NUMBER_XDR_PER_ONE_ICP);

/**
 * Returns the number of E8s for the given amount.
 *
 * E8s have a precision of 8 decimals. An error is thrown if the amount has more than 8 decimals.
 *
 * @param {number} amount
 * @returns {bigint}
 * @throws {Error} If the amount has more than 8 decimals.
 */
// TODO: GIX-2150 Make `token` mandatory.
export const numberToE8s = (amount: number, token: Token = ICPToken): bigint =>
  TokenAmount.fromNumber({
    amount,
    token,
  }).toE8s();

/**
 * Returns the number of Ulps for the given amount.
 *
 * The precision is given by the token.
 *
 * @param {Object} params
 * @param {number} parms.amount
 * @param {token} params.token
 * @returns {bigint}
 * @throws {Error} If the amount has more than number of decimals in the token.
 */
export const numberToUlps = (params: {
  amount: number;
  token: Token;
}): bigint => TokenAmountV2.fromNumber(params).toUlps();

/**
 * Returns the number of tokens for a given amount of ulps and token.
 *
 * Precision up to 8 decimals to avoid problems with JS numbers.
 */
export const ulpsToNumber = ({
  ulps,
  token: { decimals },
}: {
  ulps: bigint;
  token: Token;
}): number => {
  const e8s = ulpsToE8s({ ulps, decimals });
  return Number(e8s) / 100_000_000;
};

export function toTokenAmountV2(amount: TokenAmount): TokenAmountV2;
export function toTokenAmountV2(amount: TokenAmountV2): TokenAmountV2;
export function toTokenAmountV2(amount: undefined): undefined;
export function toTokenAmountV2(
  amount: TokenAmount | TokenAmountV2
): TokenAmountV2;
export function toTokenAmountV2(
  amount: TokenAmount | TokenAmountV2 | undefined
): TokenAmountV2 | undefined;
export function toTokenAmountV2(
  tokenAmount: TokenAmount | TokenAmountV2 | undefined
): TokenAmountV2 | undefined {
  if (isNullish(tokenAmount)) {
    return undefined;
  }
  if (tokenAmount instanceof TokenAmountV2) {
    return tokenAmount;
  }
  return TokenAmountV2.fromUlps({
    amount: tokenAmount.toE8s(),
    token: tokenAmount.token,
  });
}

export class FailedTokenAmount {
  public token: Token;

  constructor(token: Token) {
    this.token = token;
  }
}

export class UnavailableTokenAmount {
  public token: Token;

  constructor(token: Token) {
    this.token = token;
  }
}

export const sortUserTokens = (tokens: UserToken[]): UserToken[] => [
  // sort only tokens with valid balance
  ...tokens
    .filter(({ balance }) => balance instanceof TokenAmountV2)
    .sort(({ balance: balanceA }, { balance: balanceB }) =>
      (balanceA as TokenAmountV2).toUlps() >
      (balanceB as TokenAmountV2).toUlps()
        ? -1
        : 1
    ),
  // tokens without balance
  ...tokens.filter(({ balance }) => !(balance instanceof TokenAmountV2)),
];

const getUsdBalance = (token: UserToken) => {
  if (!("balanceInUsd" in token) || isNullish(token.balanceInUsd)) {
    return 0;
  }
  return token.balanceInUsd;
};

export const getTotalBalanceInUsd = (tokens: UserToken[]): number =>
  tokens.reduce((acc, token) => acc + getUsdBalance(token), 0);

export const getUsdValue = ({
  amount,
  tokenPrice,
}: {
  amount: TokenAmountV2 | TokenAmount;
  tokenPrice?: number;
}): number | undefined => {
  const amountE8s = Number(amount.toE8s());
  if (amountE8s === 0) {
    return 0;
  }
  if (isNullish(tokenPrice)) {
    return undefined;
  }
  return (amountE8s * tokenPrice) / 100_000_000;
};

export const arePricesLoaded = (
  tickers: TickersStoreData
): tickers is TickersData => nonNullish(tickers) && tickers !== "error";

/**
 * True if the prices are loaded and there is no USD price for the token.
 * While the prices load, or if they failed to load, it is false.
 */
export const isTokenWithoutPrice = ({
  tickers,
  ledgerCanisterId,
}: {
  tickers: TickersStoreData;
  ledgerCanisterId: string | undefined;
}): boolean =>
  arePricesLoaded(tickers) &&
  (isNullish(ledgerCanisterId) || isNullish(tickers[ledgerCanisterId]));

/**
 * A token without a USD price has no USD value, also for a zero amount.
 * While the prices load, or if they failed to load, a zero amount has a USD
 * value of 0.
 */
export const getUsdValueFromTickers = ({
  amount,
  ledgerCanisterId,
  tickers,
}: {
  amount: TokenAmountV2 | TokenAmount;
  ledgerCanisterId: string;
  tickers: TickersStoreData;
}): number | undefined => {
  if (isTokenWithoutPrice({ tickers, ledgerCanisterId })) return undefined;

  return getUsdValue({
    amount,
    tokenPrice: arePricesLoaded(tickers)
      ? tickers[ledgerCanisterId]
      : undefined,
  });
};

export const getLedgerCanisterIdFromToken = (
  token: Token,
  tokensByLedgerCanisterId: Record<string, IcrcTokenMetadata>
): string | undefined =>
  Object.entries(tokensByLedgerCanisterId).find(
    ([_, storeToken]) => storeToken.symbol === token.symbol
  )?.[0];
