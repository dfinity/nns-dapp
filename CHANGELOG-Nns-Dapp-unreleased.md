# Unreleased changelog NNS Dapp

All notable changes to the NNS Dapp will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

The NNS Dapp is released through proposals in the Network Nervous System. Once a
proposal is successful, the changes it released will be moved from this file to
`CHANGELOG_Nns-Dapp.md`.

## Unreleased

### Application

#### Added

#### Changed

- Hide the USD value of tokens without a USD price, and show these tokens on
  the portfolio page.
- Get the USD price of ICP, `ckBTC`, `ckETH`, `ckUSDC` and `ckUSDT` from the
  exchange rate canister.
- The launchpad cards no longer show the fully diluted valuation, and the
  project order stays fixed.

#### Deprecated

#### Removed

- Remove the old `ICPSwap` price feed from the configuration and the content
  security policy.

#### Fixed

- Warn the user to check the balance when a transaction outcome is unknown, instead of reporting a failure.
- Prevent a double payment when the user repeats a transaction with an unknown outcome.
- Let a new user import a token right after the first sign-in.
- Show "start" before "end" in the proposal payload, for example in canister
  ranges.

#### Security

- The Encode ICRC-1 Account utility now reads a large decimal subaccount ID as
  a decimal number. Before, it read it as hexadecimal and returned a different
  account.

#### Not Published

### Operations

#### Added

#### Changed

- The local test network submits all SNS proposals before it waits for the
  swaps to open, so it starts faster.
- The upgrade proposal has a short title with the short commit hash. The commit
  and the Wasm hash are in the "Wasm Verification" section.
- The UI components of gix-components are part of the nns-dapp repository,
  instead of the `@dfinity/gix-components` npm package.

#### Deprecated

#### Removed

#### Fixed

#### Security
