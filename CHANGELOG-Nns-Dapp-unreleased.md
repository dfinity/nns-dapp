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

#### Deprecated

#### Removed

#### Fixed

- Show "start" before "end" in the proposal payload, for example in canister
  ranges.

#### Security

- Build the imported-token replacement from certified data when the user imports
  a token, adds an index canister, or removes a token. A save no longer writes
  back a query response, and a save can no longer clear the list because the
  tokens were not loaded.

#### Not Published

### Operations

#### Added

#### Changed

- The local test network submits all SNS proposals before it waits for the
  swaps to open, so it starts faster.
- The upgrade proposal has a short title with the short commit hash. The commit
  and the Wasm hash are in the "Wasm Verification" section.

#### Deprecated

#### Removed

#### Fixed

#### Security
