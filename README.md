# KGLD Operations Dashboard

The daily Ethereum mainnet operations dashboard is deployed from
`outputs/kgld-dashboard` by GitHub Actions.

## Required GitHub Secrets

- `ALCHEMY_ETH_MAINNET_URL` — existing Alchemy Ethereum mainnet HTTPS endpoint.
- `KGLD_TELEGRAM_TOKEN` — Telegram bot token.
- `KGLD_TELEGRAM_CHAT_ID` — Telegram target chat ID.

## Workflow

`.github/workflows/kgld-dashboard.yml` runs through `workflow_dispatch`.
It collects onchain data, validates scripts, stamps assets, renders the dashboard
with Playwright, sends the existing Telegram package, deploys GitHub Pages, and
commits only the generated `dashboard-data.js`.

The market intelligence and content desk collectors and browser caches are
retired. Historical files under `data/` remain in the repository.

## Asset allocation

The collector reads total supply, Issue and Redeem balances against one Ethereum
block; it checks distinct addresses and uses integer wei amounts to calculate
unclassified supply. All three balances reconcile to total supply. The previous
circulating estimate and KPI definitions remain the same. Unconfirmed issuer,
MM, exchange, other wallets and Treasury/Escrow are unlinked.

The public KGLD whitepaper (section 9.3) identifies the Token, Issue and Redeem
contract functions. https://kgld.korda.im/sections/11_firststep/kgld-whitepaper-en.pdf

## Risk monitor

The existing Transfer lookup provides 24-hour mint, burn and activity data.
The new monitor checks time coverage and distinguishes unavailable lookups from
zero events. It scans standard Pause/Unpause, ownership/role/admin changes and
Upgraded event topics at the token address, reads the standard paused() selector,
and probes the EIP-1967 implementation storage slot. The public CertiK token scan
identifies a pausable token and likely EIP-1967 proxy, but the deployed ABI and
implementation source could not be independently retrieved. Positive standard
events are shown for review; absent events cannot establish full coverage.
Freeze/Unfreeze and forcedTransfer remain unverified pending ABI confirmation.

The existing Operations Brief decision rules use the legacy operational risk
data; the new security findings are presented separately. The data freshness
indicator compares the timestamp with the daily 24-hour collection interval.
A rate-limited refresh retains the previous snapshot timestamp and marks it unverified.

The existing Alchemy/Pages/Telegram pipeline was confirmed successful on
2026-12-23 (Actions run 51204700478). New RPC queries reuse the same endpoint;
their live results are verified by the updated workflow. There are no new services
or paid APIs. No wallet classification is inferred from unknown addresses.

## Local build

```bash
npm install
npm run build
TZ=Asia/Seoul npm run update-dashboard
npm run render-dashboard
```

The update command requires the existing Alchemy endpoint environment variable.
The browser reads the generated static JavaScript and never receives the key.

## GitHub Pages

Configure the repository in `Settings > Pages` with `Source: GitHub Actions`.
The workflow deploys the dashboard after each successful run.

Expected public URL:

```text
https://yghkda.github.io/kcmdt_dashboard/
```

## External Schedule

GitHub's repository scheduler did not create scheduled runs reliably for this
repository. Use an external scheduler such as cron-job.org to call:

```text
POST https://api.github.com/repos/yghkda/kcmdt_dashboard/actions/workflows/kgld-dashboard.yml/dispatches
```

Required headers:

```text
Accept: application/vnd.github+json
Authorization: Bearer <FINE_GRAINED_GITHUB_TOKEN>
Content-Type: application/json
X-GitHub-Api-Version: 2022-11-28
```

Request body:

```json
{"ref":"main"}
```

Create a fine-grained GitHub token limited to this repository with the
`Actions: Read and write` permission. Configure the external scheduler for
`09:07 Asia/Seoul`.
