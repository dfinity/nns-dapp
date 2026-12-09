import type { CanisterIdString } from "@icp-sdk/canisters/nns";

export enum TickersProviders {
  XRC = "the Exchange Rate Canister (XRC)",
}

export type ProviderLoader = () => Promise<TickersData>;
export enum ProviderErrors {
  NO_DATA = "NO_DATA",
  INVALID_ICP_PRICE = "INVALID_ICP_PRICE",
  EXPIRED_ICP_PRICE = "EXPIRED_ICP_PRICE",
}

export type TickersData = Record<CanisterIdString, number>;
export type TickersStoreData = TickersData | undefined | "error";
