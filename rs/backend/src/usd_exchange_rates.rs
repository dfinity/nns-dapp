//! USD exchange rates of the crypto assets behind the ck tokens.
//!
//! The ICP rate stays in the TVL state. These rates are only in heap memory:
//! after an upgrade, the canister gets them again within seconds.
use crate::{
    canisters::exchange_rate_canister::{Asset, AssetClass, GetExchangeRateRequest, GetExchangeRateResult},
    constants::NANOS_PER_UNIT,
    time,
    timer::{set_timer, set_timer_interval},
    tvl::{self, UsdExchangeRate},
};
use std::{cell::RefCell, collections::BTreeMap, time::Duration};

/// The XRC does not charge the production canister for these assets.
pub(crate) const CK_ASSET_SYMBOLS: [&str; 4] = ["BTC", "ETH", "USDC", "USDT"];

thread_local! {
    static RATES: RefCell<BTreeMap<String, UsdExchangeRate>> = RefCell::default();
}

pub fn init_timers() {
    set_timer_interval(
        Duration::from_secs(tvl::EXCHANGE_RATE_UPDATE_INTERVAL_SECONDS),
        update_rates,
    );
    // `set_timer_interval` does not run the callback immediately.
    set_timer(Duration::from_secs(1), update_rates());
}

pub async fn update_rates() {
    // Like for ICP, ask for a rate slightly in the past to get a rate with consensus.
    let timestamp_seconds = time::time() / NANOS_PER_UNIT - tvl::XRC_MARGIN_SECONDS;
    for symbol in CK_ASSET_SYMBOLS {
        update_rate(symbol, timestamp_seconds).await;
    }
}

async fn update_rate(symbol: &str, timestamp_seconds: u64) {
    let request = GetExchangeRateRequest {
        base_asset: Asset {
            symbol: symbol.to_string(),
            class: AssetClass::Cryptocurrency,
        },
        quote_asset: Asset {
            symbol: "USD".to_string(),
            class: AssetClass::FiatCurrency,
        },
        timestamp: Some(timestamp_seconds),
    };
    match tvl::get_exchange_rate_with_cycles_if_needed(request).await {
        Ok(GetExchangeRateResult::Ok(exchange_rate)) => {
            let rate = UsdExchangeRate {
                symbol: symbol.to_string(),
                rate: tvl::convert_to_e8s(exchange_rate.rate, exchange_rate.metadata.decimals),
                decimals: tvl::USD_E8S_DECIMALS,
                timestamp_seconds: exchange_rate.timestamp,
            };
            RATES.with(|rates| rates.borrow_mut().insert(symbol.to_string(), rate));
        }
        Ok(GetExchangeRateResult::Err(err)) => {
            ic_cdk::println!("Keeping the USD rate of {symbol} because of response error: {err:?}");
        }
        Err(err) => {
            ic_cdk::println!("Keeping the USD rate of {symbol} because of call error: {err}");
        }
    }
}

/// Returns the ICP rate first, then the rates of the ck assets that the
/// canister got from the XRC.
pub fn get_usd_exchange_rates() -> Vec<UsdExchangeRate> {
    let mut rates = tvl::get_usd_exchange_rates();
    RATES.with(|ck_rates| rates.extend(ck_rates.borrow().values().cloned()));
    rates
}

#[cfg(test)]
mod tests;
