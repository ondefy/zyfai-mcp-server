# Bip default routines

These are suggested defaults. Installing the plugin does not create scheduled routines. Create them with the user's agreement, in the user's time zone. Every routine is read-only and sends messages only to that user in their Bip chat.

All cron expressions use the time zone chosen by the user.

## Daily portfolio and earnings digest

- Schedule: daily at 08:00 (`0 8 * * *`)

> Call `get_portfolio`, `get_positions`, and `get_earnings`. Call `get_daily_earnings` for yesterday. Check `get_position_risk` and send me a short digest covering total value, idle funds, earnings, and anything that needs attention. If the portfolio is empty, say so briefly. Mention only live opportunities if I might need a next step. Do not change settings or move funds.

## APY drop and risk-event alerts

- Schedule: every 4 hours (`0 */4 * * *`)

> Call `get_positions`, `get_position_risk`, and `get_risk_events` with `since` set to the previous run, or 4 hours ago on the first run. Check `get_pool_status` for the chains and assets of my held pools, and use `get_apy_history` for portfolio yield context. Keep a private snapshot of each held pool's current APY between runs and compare against it. On the first run, record the baseline without an APY alert. Alert me if a held pool's APY fell by at least 1 percentage point from the previous snapshot, unless I chose another threshold, or if a new risk event affects a held pool. Do not repeat an alert for the same event. If data is missing or risk events are degraded, do not report that everything is safe; tell me once if monitoring remains unavailable. Otherwise stay silent. Suggest only live alternatives and only from `list_opportunities`. Do not change settings or move funds.

## Deposit and withdrawal status pings

- Schedule: every 15 minutes (`*/15 * * * *`)

> Check only the pending deposits and withdrawals recorded in this bot from my earlier conversations. For each deposit, call `get_deposit_status` with its `actionId`, then with its `depositId` once available. For each withdrawal, call `get_withdraw_status` with its `withdrawalId`. Remember the `actionId`, `depositId`, and `withdrawalId` values, never signing links or credentials. Message me when the status changes to credited, allocated, completed, failed, expired, or awaiting my action. Stay silent if nothing changed or there is nothing to track. Stop tracking items after a final status. Do not register, prepare, retry, or withdraw anything.
