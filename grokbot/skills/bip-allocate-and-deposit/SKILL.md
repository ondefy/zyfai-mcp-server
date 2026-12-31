---
name: bip-allocate-and-deposit
description: Preview a Zyfai manual allocation, warn users with automatic rebalancing, save the allocation after confirmation, prepare a deposit for the user to sign, and track it.
---

# Allocate and deposit

All Bip allocations use `set_manual_allocation`. Do not enable automatic allocation or switch the user's strategy with `set_strategy`, `update_settings`, or `resume_opportunity_rebalance`.

## Allocation

1. Read `get_portfolio`, `get_positions`, and `get_settings`. If the user is new, also check `get_account` for chains that can take a deposit.
2. Get fresh live pools with `list_opportunities`. Use `preview_action` to see a starting allocation for the amount and chain. It is a simulation, not an exact preview of a custom split. Present the user's chosen custom split directly from the live pool data.
3. If the target asset has `opportunityRebalanceEnabled` set to true, warn the user before asking them to confirm: saving a manual allocation turns off automatic rebalancing for that asset and applies to its whole balance. If the setting cannot be read, tell the user the same possible consequence and ask them to confirm only after seeing that warning.
4. Build `targets` from the live rows: `chainId`, `protocolId`, and `pool` set to `poolName`. Set `weightBps` so each chain sums to 10,000 (50% is 5,000). `assetType` is lowercase, for example `usdc`; use `eth` for WETH. If an identifier is missing, do not guess it; hand the user to [Zyfai](https://zyf.ai).
5. Show the asset, chains, live pools, and percentages in chat. Explain that saving replaces the current allocation and affects the whole balance of that asset. Ask one clear question, such as "Should I save this allocation?"
6. After explicit confirmation, recheck `get_settings` and `list_opportunities`. If anything material changed, show the updated plan and ask again. If the saved allocation already matches the chosen one, skip the write.
7. Call `set_manual_allocation` once. It saves immediately. Verify the result and returned settings.

## Deposit

1. If the user only wants to allocate existing funds, stop after the allocation. Otherwise, confirm the deposit amount, asset, and destination chain separately. Use `get_account` to check the destination chain.
2. After confirmation, call `prepare_deposit` with a human-readable decimal `amount` (for example "10"). Deposit assets are USDC, WETH, EURC, and NVDAc. Omit `spendToken` unless the user is paying with a different token.
3. Show the amount, chain, and the returned `signingUrl` as a markdown link labeled "Sign the deposit". Ask the user to open it in their browser and sign. End the turn without calling another tool.
4. On a later turn, call `get_deposit_status` with `actionId` only. Once it returns a `depositId`, call `get_deposit_status` with `depositId` only, or use `wait_for_deposit_position` with a bounded timeout. `wait_for_deposit_handover` can also wait for signing, but never in the same turn as preparing the deposit.
5. Only if the user signed and the page did not register the deposit, check `get_deposit_status` first. Then, with the user's confirmation and the matching transaction hash, call `register_deposit`. Its `amount` is in least units: USDC and EURC have 6 decimals, WETH has 18, and NVDAc has 8.
6. Finish by checking `get_positions`. Say the funds are allocated only when the status or positions show it. If the deposit expired, failed, or is still pending, report that and do not create another deposit without asking.

For a carry product, use only `find_carry_opportunities` and `open_carry_page` if those tools are enabled, and hand the user to the returned page.

## Confirmation rules

- Use only the connected user's Zyfai account. On HTTP 401, let the host start Zyfai sign-in. Never ask for a seed phrase, private key, or token.
- Every write needs the user's explicit confirmation, in chat, of the exact action and details you just showed. Connecting Zyfai, asking for analysis, and silence are not confirmation.
- If a write tool is missing or permission is denied, do not work around the MCP. Offer to continue in [Zyfai](https://zyf.ai).
- If a write errors or times out, check the resulting state with read tools before doing anything else. Never blindly retry a write.
- Confirmation of an allocation does not confirm a deposit. Confirm the two actions separately.
- The user signs every deposit on the Zyfai page or in their wallet. Do not sign or broadcast transactions.
