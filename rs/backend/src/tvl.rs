use crate::{
    canisters::{exchange_rate_canister, governance},
    constants::{E8S_PER_UNIT, NANOS_PER_UNIT},
    state::{with_state, with_state_mut},
    time,
    timer::{set_timer, set_timer_interval},
};
use candid::{CandidType, Nat};
use std::time::Duration;

pub mod state;

pub(crate) const XRC_MARGIN_SECONDS: u64 = 60 * 5;
pub(crate) const EXCHANGE_RATE_UPDATE_INTERVAL_SECONDS: u64 = 5 * 60;
const LOCKED_ICP_UPDATE_INTERVAL_SECONDS: u64 = 6 * 60 * 60; // 4 times a day
/// The number of decimals of `usd_e8s_per_icp`.
pub(crate) const USD_E8S_DECIMALS: u32 = 8;
// The cycles that the XRC asks from callers that are not on its list of
// privileged canisters. It refunds what it does not use.
const XRC_REQUEST_CYCLES: u128 = 1_000_000_000;

#[derive(CandidType, Debug, PartialEq)]
pub struct TvlResult {
    pub tvl: Nat, // Total Value Locked in whole USD.
    pub time_sec: Nat,
}

#[derive(CandidType, Debug, PartialEq)]
pub enum TvlResponse {
    Ok(TvlResult),
}

/// The USD price of one unit of an asset is `rate / 10^decimals`.
#[derive(CandidType, Clone, Debug, PartialEq)]
pub struct UsdExchangeRate {
    /// The symbol of the asset in the exchange rate canister (XRC), for example "ICP".
    pub symbol: String,
    pub rate: u64,
    pub decimals: u32,
    /// When the XRC observed this rate, in seconds since the Unix epoch.
    pub timestamp_seconds: u64,
}

pub fn init_timers() {
    start_updating_exchange_rate_in_background();
    start_updating_locked_icp_in_the_background();
}

pub fn start_updating_exchange_rate_in_background() {
    set_timer_interval(
        Duration::from_secs(EXCHANGE_RATE_UPDATE_INTERVAL_SECONDS),
        update_exchange_rate,
    );
    // `set_timer_interval` does not run the callback immediately so we also
    // call it after 1 second to have an exchange rate available soon.
    set_timer(Duration::from_secs(1), update_exchange_rate());
}

fn start_updating_locked_icp_in_the_background() {
    set_timer_interval(
        Duration::from_secs(LOCKED_ICP_UPDATE_INTERVAL_SECONDS),
        update_locked_icp_e8s,
    );
    // `set_timer_interval` does not run the callback immediately so we also
    // call it after 1 second to have an exchange rate available soon.
    set_timer(Duration::from_secs(1), update_locked_icp_e8s());
}

/// Converts a number such that it can be interpreted as a fixed-point number
/// with 8 decimal places.
///
/// For example, if `amount` is 123 and `decimals` is 2, the input is
/// interpreted as 1.23, by moving the decimal point 2 positions to the left.
/// In the output, we want to represent this with 8 decimals instead of 2, so
/// from 1.23 we move the decimal point 8 positions to the right to get
/// `123_000_000`.
pub(crate) fn convert_to_e8s(amount: u64, decimals: u32) -> u64 {
    // Copied from https://github.com/dfinity/ic/blob/6760029ea4e9be8170984b023391cb72ff3b6398/rs/rosetta-api/tvl/src/lib.rs#L166C1-L174C6
    if decimals >= 8 {
        // If there are at least 8 decimal places, divide by 10^(decimals - 8)
        // to shift the decimal point to the left.
        amount / 10u64.pow(decimals - 8)
    } else {
        // If there are fewer than 8 decimal places, multiply by 10^(8 - decimals)
        // to shift the decimal point to the right.
        amount * 10u64.pow(8 - decimals)
    }
}

/// Calls the XRC without cycles first, because the production canister is on
/// the XRC list of privileged canisters and pays nothing. Other deployments
/// get `NotEnoughCycles` and call again with cycles.
pub(crate) async fn get_exchange_rate_with_cycles_if_needed(
    request: exchange_rate_canister::GetExchangeRateRequest,
) -> Result<exchange_rate_canister::GetExchangeRateResult, String> {
    let result = exchange_rate_canister::get_exchange_rate(request.clone(), 0).await;
    if result
        == Ok(exchange_rate_canister::GetExchangeRateResult::Err(
            exchange_rate_canister::ExchangeRateError::NotEnoughCycles,
        ))
    {
        return exchange_rate_canister::get_exchange_rate(request, XRC_REQUEST_CYCLES).await;
    }
    result
}

pub async fn update_exchange_rate() {
    // We query XRC data slightly in the past to be sure to have a price with consensus.
    //
    // NOTE: The API suggests we could just not specify a timestamp in order to
    // get the latest available exchange rate. But this is how it was
    // implemented in the TVL canister, so we stick to this, at least for now.
    // See https://github.com/dfinity/ic/blob/6760029ea4e9be8170984b023391cb72ff3b6398/rs/rosetta-api/tvl/src/lib.rs#L30
    let timestamp_seconds = time::time() / NANOS_PER_UNIT - XRC_MARGIN_SECONDS;

    let usd = exchange_rate_canister::Asset {
        symbol: "USD".to_string(),
        class: exchange_rate_canister::AssetClass::FiatCurrency,
    };
    let icp = exchange_rate_canister::Asset {
        symbol: "ICP".to_string(),
        class: exchange_rate_canister::AssetClass::Cryptocurrency,
    };

    // Retrieve last ICP/USD value.
    let args = exchange_rate_canister::GetExchangeRateRequest {
        base_asset: icp,
        quote_asset: usd,
        timestamp: Some(timestamp_seconds),
    };

    let xrc_result = get_exchange_rate_with_cycles_if_needed(args).await;
    let exchange_rate = match xrc_result {
        Ok(exchange_rate_canister::GetExchangeRateResult::Ok(exchange_rate)) => exchange_rate,
        Ok(exchange_rate_canister::GetExchangeRateResult::Err(err)) => {
            with_state(|s| {
                ic_cdk::println!(
                    "Keeping usd_e8s_per_icp for TVL at {} because of response error: {:?}",
                    s.tvl_state.usd_e8s_per_icp,
                    err
                );
            });
            return;
        }
        Err(err) => {
            with_state(|s| {
                ic_cdk::println!(
                    "Keeping usd_e8s_per_icp for TVL at {} because of call error: {:?}",
                    s.tvl_state.usd_e8s_per_icp,
                    err
                );
            });
            return;
        }
    };

    let exchange_rate_canister::ExchangeRate {
        rate,
        timestamp,
        metadata,
        ..
    } = exchange_rate;
    let decimals = metadata.decimals;
    let usd_e8s_per_icp = convert_to_e8s(rate, decimals);
    with_state_mut(|s| {
        s.tvl_state.usd_e8s_per_icp = usd_e8s_per_icp;
        s.tvl_state.exchange_rate_timestamp_seconds = timestamp;
    });
    ic_cdk::println!("Updated usd_e8s_per_icp for TVL to {}", usd_e8s_per_icp);
}

pub async fn update_locked_icp_e8s() {
    let metrics_result = governance::get_metrics().await;
    with_state_mut(|s| match metrics_result {
        Ok(Ok(metrics)) => {
            s.tvl_state.total_locked_icp_e8s = metrics.total_locked_e8s;
            ic_cdk::println!("Updated total_locked_icp_e8s for TVL to {}", metrics.total_locked_e8s);
        }
        Ok(Err(err)) => {
            ic_cdk::println!(
                "Keeping total_locked_icp_e8s for TVL at {} because of response error: {}",
                s.tvl_state.total_locked_icp_e8s,
                err
            );
        }
        Err(err) => {
            ic_cdk::println!(
                "Keeping total_locked_icp_e8s for TVL at {} because of call error: {}",
                s.tvl_state.total_locked_icp_e8s,
                err
            );
        }
    });
}

pub fn get_tvl() -> TvlResponse {
    with_state(|s| {
        let state = &s.tvl_state;
        let locked_u128 = u128::from(state.total_locked_icp_e8s);
        let rate_u128 = u128::from(state.usd_e8s_per_icp);
        let e8s_per_unit = u128::from(E8S_PER_UNIT);
        let tvl = locked_u128 * rate_u128 / e8s_per_unit / e8s_per_unit;
        let time_sec = state.exchange_rate_timestamp_seconds;

        TvlResponse::Ok(TvlResult {
            tvl: Nat::from(tvl),
            time_sec: Nat::from(time_sec),
        })
    })
}

/// Returns the USD exchange rates that the canister got from the XRC.
/// The list is empty until the first rate arrives.
pub fn get_usd_exchange_rates() -> Vec<UsdExchangeRate> {
    with_state(|s| {
        let state = &s.tvl_state;
        if state.usd_e8s_per_icp == 0 {
            return vec![];
        }
        vec![UsdExchangeRate {
            symbol: "ICP".to_string(),
            rate: state.usd_e8s_per_icp,
            decimals: USD_E8S_DECIMALS,
            timestamp_seconds: state.exchange_rate_timestamp_seconds,
        }]
    })
}

#[cfg(test)]
pub(crate) mod tests;
