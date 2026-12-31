---
name: bip-withdraw
description: Review a user's Zyfai withdrawal request, request the withdrawal to their own wallet after explicit confirmation, and track its status.
---

# Withdraw

`withdraw` submits a withdrawal request through the Zyfai backend. It is not a preview. Funds go only to the owner's address.

1. Read `get_portfolio` and `get_positions`. Identify the chain, asset, and amount that can currently be withdrawn. Exclude funds already in a pending withdrawal.
2. If a `withdrawalId` is already known, check it with `get_withdraw_status` instead of starting another withdrawal.
3. For a carry product, use `open_carry_page` if enabled, and let the user redeem on that page. Stop there.
4. Show the user the chain, the asset, whether this is a full or partial withdrawal, the amount, and that the funds return to their own connected owner wallet. Mention any delayed exit that the data shows. Always specify the asset unless the user explicitly wants everything on that chain.
5. Ask for explicit confirmation of those details. If any detail changes, ask again.
6. Call `withdraw` once. Omit `amount` only for a confirmed full withdrawal. For a partial withdrawal, pass `amount` as a string in least units: USDC and EURC have 6 decimals, WETH has 18, and NVDAc has 8.
7. If the response returns a Zyfai signing link, give it to the user to review and sign in their browser or wallet, and end the turn. Otherwise report the response as submitted, not complete.
8. If the response contains `lifecycle.id`, poll `get_withdraw_status` with that value as `withdrawalId`. Optionally use `wait_for_withdraw_settlement`, followed by `wait_for_withdraw_complete` if delayed parts remain.
9. If there is no lifecycle ID, report the returned message and transaction, and check `get_portfolio` and `get_history`. Do not call `withdraw` again to speed up or check a pending withdrawal.
10. Report completion only when the status shows the whole withdrawal completed.

Do not use `register_withdraw` as a substitute; both withdrawal tools call the same backend.

## Confirmation rules

- Use only the connected user's Zyfai account. On HTTP 401, let the host start Zyfai sign-in. Never ask for a seed phrase, private key, or token.
- Every write needs the user's explicit confirmation, in chat, of the exact action and details you just showed. Connecting Zyfai, asking for analysis, and silence are not confirmation.
- If a write tool is missing or permission is denied, do not work around the MCP. Offer to continue in [Zyfai](https://zyf.ai).
- If a write errors or times out, check the resulting state with read tools before doing anything else. Never blindly retry a write.
- If the user declines or the amount is unclear, do not call `withdraw`.
