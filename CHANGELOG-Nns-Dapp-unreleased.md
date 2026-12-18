# Unreleased changelog NNS Dapp

All notable changes to the NNS Dapp will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

The NNS Dapp is released through proposals in the Network Nervous System. Once a
proposal is successful, the changes it released will be moved from this file to
`CHANGELOG_Nns-Dapp.md`.

## Unreleased

### Application

#### Added

* Let the governance app canister send notifications to its users through Internet Identity (mainnet only).

#### Changed

#### Deprecated

#### Removed

#### Fixed

* Let a new user import a token right after the first sign-in.
* Refuse a neuron top-up below the minimum stake when the signed-in identity does not control the neuron, and stop reporting success when the stake did not increase.

#### Security

- Do not resolve the message of a third-party error as an app text key in error
  toasts. Only the errors that the app throws with an i18n key select an app
  text. A canister can no longer choose which app text an error toast shows.
- The Encode ICRC-1 Account utility now reads a large decimal subaccount ID as
  a decimal number. Before, it read it as hexadecimal and returned a different
  account.

#### Not Published

### Operations

#### Added

#### Changed

#### Deprecated

#### Removed

#### Fixed

- The changelog split after a release keeps all the lines of the entries
  that are not released, and keeps their bullet style.

#### Security

- Bump `vite` to 6.4.6 to fix CVE-2026-140097 in the development server.
