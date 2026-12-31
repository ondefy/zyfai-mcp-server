---
name: bip-portfolio-check
description: Check a user's Zyfai portfolio, earnings, and risks on held pools, or investigate why funds are not earning after a deposit. Read-only.
---

# Portfolio check

This playbook is read-only.

## Overview

1. Call `get_portfolio` and `get_positions`. Report total value, positions, current rates, and idle funds. An empty portfolio is a valid result. Show user-readable amounts and distinguish formatted amounts from atomic base units.
2. Call `get_earnings` for totals and `get_daily_earnings` for the requested period. Default to the last 7 days. Add `get_apy_history` if the user asks about yield trends.
3. Call `get_position_risk` and `get_risk_events`. Filter risk events to pools and chains the user currently holds. If a position is unmatched, or `get_risk_events` reports `degraded` or truncated data, say that the risk check is incomplete.
4. Add detail for a held pool only when useful, with `get_pool_status`, `get_pool_risk`, or `get_pool_risk_metrics`.
5. Lead with anything that needs attention, then give a short summary. If the user wants a new opportunity, use only currently live pools from `list_opportunities`.

## Why am I not earning?

1. If you have a deposit ID, call `get_deposit_status` with either `actionId` or `depositId`, not both.
2. If you do not have an ID, call `get_history` for the relevant chain and `get_first_deposit`. Ask the user which deposit they mean if more than one matches.
3. Call `get_positions`, `get_portfolio`, `get_settings`, and `get_earnings`. Add `get_daily_earnings` for recent days.
4. Explain the state supported by the data:
   - The deposit is awaiting the user's signature or credit.
   - The deposit was credited but has not yet reached a pool.
   - Funds are idle, an allocation is missing, or settings show a suspended vault or an unconfigured chain.
   - Funds are in a position, but earnings are still small or not yet reported.
   - The read failed, so the state is unknown.
5. Give the single next step. Suggest only live pools if the user wants to allocate idle funds.

## Confirmation rules

- Use only the connected user's Zyfai account. On HTTP 401, let the host start Zyfai sign-in. Never ask for credentials.
- Do not register deposits, save allocations, change settings, or withdraw in this playbook. If the user then asks for a change, switch to the relevant playbook and get explicit confirmation of that exact action.
- Do not invent a cause when the data is missing.
