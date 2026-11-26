# Bip integration

Bip is the name of Zyfai’s in-app companion. Label its signing handoff and return path **Bip**. The stable `zyfai-in-app` OAuth client and `mcp:tools:write:prepare-deposit` permission identify the integration; they are protocol identifiers, not user-facing branding.

**Nothing appears before Bip needs to ask for it.** MCP supplies facts and a narrowly scoped signing handoff. It should not force tool names, raw URLs, tickets, scopes or infrastructure details into the conversational UI. Reveal a deposit review action only when an explicit request has been validated. Keep wallet connection and strategy/withdrawal UI contextual in the web app.

Minimalism does not broaden authority. Bip can prepare a deposit for separate user review and signing. It cannot register a deposit, withdraw or change settings with the preparation grant. External MCP clients keep their existing permissions and names. See [golden prompts](golden-prompts.md) for deterministic and live acceptance checks.
