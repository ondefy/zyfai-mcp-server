# Bip for Grok Bot

This folder packages the Zyfai MCP server as **Bip**, an installable Grok Bot: a hosted connector, four skills, a persona, suggested routines, and instructions for building a bot template. The Zyfai MCP is the product. Bip's analysis stays in Zyfai's backend, and every action goes through the MCP tools.

The package lives here so a tool change and its skill update can land in the same pull request. The existing Zyfai plugin at the repository root and the ChatGPT package in [../plugin/](../plugin/) are unchanged.

## Layout

| File | Purpose |
| --- | --- |
| [plugin.json](./plugin.json) | Agent Plugins manifest |
| [mcp.json](./mcp.json) | Hosted Streamable HTTP MCP connection to `https://mcp.zyf.ai/mcp` |
| [persona.md](./persona.md) | Bip's persona and five specialists |
| [skills/](./skills/) | Four playbooks, one `SKILL.md` per skill |
| [routines.md](./routines.md) | Suggested read-only schedules and prompts |
| [bot-template.md](./bot-template.md) | Contents of a Bip bot template and manual publishing steps |

The manifest uses the same Agent Plugins 1.0.0 format as the repository's root [plugin.json](../plugin.json) and [mcp.json](../mcp.json). Cursor documents this format, together with `skills/<name>/SKILL.md`, in its [plugin reference](https://cursor.com/docs/reference/plugins). The manifest omits the `displayName` field used by the root manifest because the [published schema](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) does not define it. The format does not define persona, routine, or bot-template components, so those are set up manually.

## Try it locally

From a checkout of this repository:

```bash
mkdir -p ~/.cursor/plugins/local/zyfai-bip
cp -R grokbot/. ~/.cursor/plugins/local/zyfai-bip/
```

Reload Cursor and find `zyfai-bip` under **Customize**, following [Cursor's plugin guide](https://cursor.com/docs/plugins). In Grok Bot, you can also ask the bot to add `https://mcp.zyf.ai/mcp`. Complete Zyfai sign-in through OAuth when a personal tool asks for it. The plugin contains no credentials.

## Skill to tool mapping

| Skill or document | MCP tools |
| --- | --- |
| `bip-discover-and-review` | `list_opportunities`, `find_opportunities`, `compare_opportunities`, `get_pool_status`, `get_pool_risk`, `get_pool_risk_metrics`, `get_risk_events`, `bip_list_agents`, `bip_review_thesis`, `bip_consult_specialist`, `bip_chat` |
| `bip-allocate-and-deposit` | `get_portfolio`, `get_positions`, `get_settings`, `get_account`, `list_opportunities`, `preview_action`, `set_manual_allocation`, `prepare_deposit`, `get_deposit_status`, `wait_for_deposit_position`, `wait_for_deposit_handover`, `register_deposit`; carry only: `find_carry_opportunities`, `open_carry_page` |
| `bip-portfolio-check` | `get_portfolio`, `get_positions`, `get_earnings`, `get_daily_earnings`, `get_apy_history`, `get_position_risk`, `get_risk_events`, `get_pool_status`, `get_pool_risk`, `get_pool_risk_metrics`, `get_deposit_status`, `get_history`, `get_first_deposit`, `get_settings`, `list_opportunities` |
| `bip-withdraw` | `get_portfolio`, `get_positions`, `withdraw`, `get_withdraw_status`, `wait_for_withdraw_settlement`, `wait_for_withdraw_complete`, `get_history`; carry only: `open_carry_page` |
| Routines | Portfolio, earnings, and risk reads; `get_deposit_status`, `get_withdraw_status` |

## Server tool surface

Source: [../src/tools/index.ts](../src/tools/index.ts).

| Type | Availability | Tools |
| --- | --- | --- |
| Read | Always registered | `get_account`, `get_portfolio`, `get_positions`, `find_opportunities`, `compare_opportunities`, `preview_action`, `get_settings`, `list_opportunities`, `get_pool_status`, `get_pool_risk`, `get_strategy_risk`, `get_pool_risk_metrics`, `get_risk_events`, `get_position_risk`, `get_earnings`, `get_daily_earnings`, `get_apy_history`, `get_history`, `get_first_deposit`, `get_rebalance_frequency`, `wait_for_deposit_handover`, `get_deposit_status`, `wait_for_deposit_position`, `get_withdraw_status`, `wait_for_withdraw_settlement`, `wait_for_withdraw_complete` |
| Read | Installed SDK supports Bip; user needs an approved wallet | `bip_list_agents`, `bip_consult_specialist`, `bip_review_thesis` |
| Read | Installed SDK also supports Bip chat | `bip_chat` |
| Optional carry | `MCP_CARRY_TOOLS_ENABLED=true` | `find_carry_opportunities`, `open_carry_page` |
| Legacy read | `MCP_REGISTER_LEGACY_PROTOCOL_TOOLS=true` | `get-available-protocols` |
| Write | `MCP_WRITE_TOOLS_ENABLED=true` and matching OAuth write scopes | `prepare_deposit`, `register_deposit`, `withdraw`, `register_withdraw`, `set_manual_allocation`, `set_strategy`, `update_settings`, `resume_opportunity_rebalance` |

Bip does not use the strategy or automatic-rebalancing write tools. Its allocations are always manual and chosen with the user.

## Signing boundary

For deposits, Bip prepares the request and gives the user a link returned by `prepare_deposit`. The user reviews and signs on the Zyfai page or in their wallet. Bip never asks for or handles a seed phrase or private key.

Two write tools take effect without a separate signing page:

- `set_manual_allocation` saves the allocation immediately. It turns off automatic rebalancing for the whole asset and applies to that asset's whole balance.
- `withdraw` submits a withdrawal request through the Zyfai backend. Funds return only to the owner's address. Delayed vault exits can take longer. If the response includes a signing link, the user completes that step themselves.

Bip therefore asks for explicit confirmation in chat before every write. Scheduled routines never write.

## Known MCP gaps

- **Thin chat response.** The standard `bip_chat` response contains text, activity, and missing fields. It does not return structured crew scores, thesis suggestions, or suggested replies, and it cannot accept the current thesis as a separate input. The skills use `bip_review_thesis` and keep the conversation's thesis themselves.
- **No two-step allocation.** There is no MCP tool to propose, confirm, or cancel a pending allocation. `preview_action` only simulates a starting allocation, and `set_manual_allocation` saves raw targets directly. Confirmation is enforced by the skill instructions, not by the server.
- **Progress streaming.** Progress streaming may still fail with delegated tokens. The backend's chat stream route is the browser-oriented turn stream, and the specialist consultation and thesis review stream routes used by this server were not present on the Zyfai API main branch when this package was written. The MCP falls back to a non-streaming call for 404, 405, and 501 responses, but not for 401 or 403. This has not been verified live with a delegated token.
- **Write deployment.** The repository's release documentation says the public read host does not expose write tools. Until the configured endpoint is a deployment with write tools enabled, Bip can read and analyze, and must send users to Zyfai to allocate, deposit, or withdraw.

## Tests

[../src/tools/grokbot-plugin.test.ts](../src/tools/grokbot-plugin.test.ts) runs as part of `pnpm run check`. It checks that every tool name referenced in this folder is registered by the server, that each skill has valid frontmatter, and that the MCP configuration matches the existing hosted connection. To keep this check simple, use snake case in these documents only for MCP tool names.

## Publish checklist

- [ ] Run `pnpm run check`.
- [ ] Complete every item under "To confirm before publishing".
- [ ] Install the plugin locally and run all four skills with a test account. Test writes only on staging.
- [ ] Verify OAuth sign-in, read-only permissions, and that declining a confirmation leaves the account unchanged.
- [ ] Verify that routines stay read-only and notify only the user.
- [ ] Review the package for secrets and personal data.
- [ ] Decide whether to distribute this plugin beside the existing root Zyfai plugin. Multi-plugin repositories use a root `.cursor-plugin/marketplace.json`, as described in the [plugin reference](https://cursor.com/docs/reference/plugins).
- [ ] Submit through the [Cursor Marketplace publish page](https://cursor.com/marketplace/publish) or the applicable Grok Bot process.
- [ ] Create and test the bot template using [bot-template.md](./bot-template.md).

## To confirm before publishing

- That Grok Bot itself loads an Agent Plugins package from the `grokbot/` subdirectory, including both skills and the MCP connection.
- How Grok Bot loads `persona.md`, `routines.md`, and `bot-template.md`, and the exact publishing flow for a shared bot template.
- Whether the marketplace listing should use a separate subdirectory entry or replace the existing root plugin, and whether the `zyfai-bip` name is available.
- Whether `https://mcp.zyf.ai/mcp` exposes the write tools to the intended users, or whether the package needs the URL of a dedicated write-enabled deployment. No such public URL is defined in this repository.
- Whether progress streaming works with delegated user tokens.
