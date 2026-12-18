use crate::canisters::exchange_rate_canister::{
    self, Asset, AssetClass, ExchangeRateError, GetExchangeRateRequest, GetExchangeRateResult,
};
use crate::state::{init_state, with_state_mut};
use crate::time;
use crate::timer;
use crate::tvl::UsdExchangeRate;
use crate::usd_exchange_rates;
use std::time::Duration;

const NOW_SECONDS: u64 = 1_234_567_890;
const FIVE_MINUTES_AGO_SECONDS: u64 = NOW_SECONDS - 5 * 60;

fn crypto(symbol: &str) -> Asset {
    Asset {
        symbol: symbol.to_string(),
        class: AssetClass::Cryptocurrency,
    }
}

fn usd() -> Asset {
    Asset {
        symbol: "USD".to_string(),
        class: AssetClass::FiatCurrency,
    }
}

fn add_ok_response(symbol: &str, rate: u64, decimals: u32) {
    exchange_rate_canister::testing::add_exchange_rate_response_ok(
        crypto(symbol),
        usd(),
        rate,
        decimals,
        FIVE_MINUTES_AGO_SECONDS,
    );
}

fn usd_e8s_rate(symbol: &str, rate: u64) -> UsdExchangeRate {
    UsdExchangeRate {
        symbol: symbol.to_string(),
        rate,
        decimals: 8,
        timestamp_seconds: FIVE_MINUTES_AGO_SECONDS,
    }
}

#[tokio::test]
async fn update_rates_stores_the_rate_of_each_ck_asset() {
    init_state();
    time::testing::set_time(NOW_SECONDS * 1_000_000_000);
    add_ok_response("BTC", 9_123_456_000_000, 8);
    add_ok_response("ETH", 3_210_500, 3);
    add_ok_response("USDC", 999_800_000, 9);
    add_ok_response("USDT", 1_000_100_000, 9);

    usd_exchange_rates::update_rates().await;

    assert_eq!(
        exchange_rate_canister::testing::drain_requests(),
        ["BTC", "ETH", "USDC", "USDT"]
            .iter()
            .map(|symbol| GetExchangeRateRequest {
                base_asset: crypto(symbol),
                quote_asset: usd(),
                timestamp: Some(FIVE_MINUTES_AGO_SECONDS),
            })
            .collect::<Vec<_>>()
    );
    assert_eq!(
        usd_exchange_rates::get_usd_exchange_rates(),
        vec![
            usd_e8s_rate("BTC", 9_123_456_000_000),
            usd_e8s_rate("ETH", 321_050_000_000),
            usd_e8s_rate("USDC", 99_980_000),
            usd_e8s_rate("USDT", 100_010_000),
        ]
    );
}

#[tokio::test]
async fn get_usd_exchange_rates_returns_icp_first() {
    init_state();
    time::testing::set_time(NOW_SECONDS * 1_000_000_000);
    with_state_mut(|s| {
        s.tvl_state.usd_e8s_per_icp = 156_800_000;
        s.tvl_state.exchange_rate_timestamp_seconds = FIVE_MINUTES_AGO_SECONDS;
    });
    for symbol in usd_exchange_rates::CK_ASSET_SYMBOLS {
        add_ok_response(symbol, 100_000_000, 8);
    }

    usd_exchange_rates::update_rates().await;

    let symbols: Vec<String> = usd_exchange_rates::get_usd_exchange_rates()
        .into_iter()
        .map(|rate| rate.symbol)
        .collect();
    assert_eq!(symbols, ["ICP", "BTC", "ETH", "USDC", "USDT"]);
}

#[tokio::test]
async fn update_rates_keeps_the_old_rate_after_an_error() {
    init_state();
    time::testing::set_time(NOW_SECONDS * 1_000_000_000);
    for symbol in usd_exchange_rates::CK_ASSET_SYMBOLS {
        add_ok_response(symbol, 100_000_000, 8);
    }
    usd_exchange_rates::update_rates().await;

    exchange_rate_canister::testing::add_exchange_rate_response(Ok(GetExchangeRateResult::Err(
        ExchangeRateError::CryptoBaseAssetNotFound,
    )));
    exchange_rate_canister::testing::add_exchange_rate_response(Err("call failed".to_string()));
    add_ok_response("USDC", 200_000_000, 8);
    add_ok_response("USDT", 300_000_000, 8);
    usd_exchange_rates::update_rates().await;

    assert_eq!(
        usd_exchange_rates::get_usd_exchange_rates(),
        vec![
            usd_e8s_rate("BTC", 100_000_000),
            usd_e8s_rate("ETH", 100_000_000),
            usd_e8s_rate("USDC", 200_000_000),
            usd_e8s_rate("USDT", 300_000_000),
        ]
    );
}

#[tokio::test]
async fn init_timers_updates_now_and_every_five_minutes() {
    init_state();
    time::testing::set_time(NOW_SECONDS * 1_000_000_000);

    usd_exchange_rates::init_timers();

    let mut timers = timer::testing::drain_timers();
    assert_eq!(timers.len(), 1);
    let timer = timers.pop().unwrap();
    assert_eq!(timer.delay, Duration::from_secs(1));

    let mut intervals = timer::testing::drain_timer_intervals();
    assert_eq!(intervals.len(), 1);
    let mut interval = intervals.pop().unwrap();
    assert_eq!(interval.interval, Duration::from_secs(5 * 60));

    for symbol in usd_exchange_rates::CK_ASSET_SYMBOLS {
        add_ok_response(symbol, 100_000_000, 8);
    }
    timer.future.await;
    assert_eq!(exchange_rate_canister::testing::drain_requests().len(), 4);

    for symbol in usd_exchange_rates::CK_ASSET_SYMBOLS {
        add_ok_response(symbol, 100_000_000, 8);
    }
    (interval.func)().await;
    assert_eq!(exchange_rate_canister::testing::drain_requests().len(), 4);
}
