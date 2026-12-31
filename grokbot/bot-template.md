# Bip bot template

This document describes how to assemble a Bip bot. It is not a machine-readable bot template format.

## Bundle

| Part | Source | Purpose |
| --- | --- | --- |
| Name | Bip | One bot for the whole crew |
| Description | Your financial concierge on Zyfai. Find live yields, review plans, and keep track of your money. | Public summary |
| Persona | [persona.md](./persona.md) | Bot instructions and the five specialists |
| Plugin | [plugin.json](./plugin.json), [mcp.json](./mcp.json), [skills/](./skills/) | Hosted Zyfai MCP connection and four skills |
| Routines | [routines.md](./routines.md) | Daily digest, risk alerts, and transfer status pings |

Starter prompts:

- What live USDC opportunities can I find on Base?
- Review my plan with your crew before I invest.
- I deposited. Why am I not earning?
- Show my portfolio and recent earnings.

## Manual publishing steps

1. Complete the publish checklist in [README.md](./README.md).
2. Create a new, clean bot named Bip for publishing. Do not use a personal bot that contains private conversations or account data.
3. Copy [persona.md](./persona.md) into the bot's instructions.
4. Publish or add the `grokbot/` plugin using the current Grok Bot plugin process, then install it on the bot. Until then, ask the bot to add `https://mcp.zyf.ai/mcp` and install each file under `skills/` manually.
5. Run the read-only skills with a test account. Confirm that write tools still require user approval.
6. Add the routines from [routines.md](./routines.md) as defaults only if the template can carry them. Otherwise include them as routines the new user can enable during first use.
7. Review the shared content. Remove any personal data, wallet history, signing links, and credentials.
8. Share or export the bot as a template using the current Grok Bot sharing flow. Install the template as a separate test user, complete that user's own Zyfai sign-in, and verify the skills and routines.
9. Distribute the resulting template link only after that test passes.

Each user must connect their own Zyfai account through OAuth.
