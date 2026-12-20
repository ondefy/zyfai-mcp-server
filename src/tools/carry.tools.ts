import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { scopeIncludes } from "../auth/request-context.js";
import { requireAuthForTool } from "../auth/user-scope.js";
import { config } from "../config/env.js";
import { carryPageUrl } from "../services/carry.js";
import type { ZyfaiApiService } from "../services/zyfai-api.service.js";
import { READ_TOOL_ANNOTATIONS } from "./tool-annotations.js";
import { onlyAvailableCarryRoutes } from "./live-opportunities.js";
import { toolError, toolJsonContent } from "./tool-response.js";

/** Discovery uses the SDK. Money movement stays on the owner-authenticated carry page. */
export function registerCarryTools(server: McpServer, api: ZyfaiApiService) {
  server.tool(
    "find_carry_opportunities",
    "Explore Base cbBTC collateral / USDC debt carry routes. LTV is a fraction (0.5 = 50%). Quotes are indicative, not realised APY or guaranteed execution. Explain liquidation risk and distinguish this product from ordinary yield. Never choose a non-executable route for a deposit.",
    {
      ltv: z.number().min(0.2).max(0.8).default(0.5),
      strategy: z.enum(["conservative", "balanced", "advanced"]).default("conservative"),
    },
    READ_TOOL_ANNOTATIONS,
    async ({ ltv, strategy }) => {
      try {
        const tier = { conservative: "safe", balanced: "degen", advanced: "async" } as const;
        const routes = onlyAvailableCarryRoutes(
          await api.getCarryOpportunities({ ltv, strategy: tier[strategy] }),
        );
        return toolJsonContent({
          productType: "carry", chainId: 8453, collateralAsset: "cbBTC", borrowAsset: "USDC",
          targetLtv: ltv, quoteType: "indicative", routes,
          risk: "Borrowing can produce negative carry and collateral liquidation. The engine may lend cbBTC without borrowing.",
        });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Carry discovery unavailable");
      }
    },
  );

  server.tool(
    "open_carry_page",
    "Provide the Zyfai carry page for the connected owner to review their position, deposit, change settings, or request full redemption. Does not reserve, sign, transfer, redeem, or read the user's private carry book. Never use ordinary deposit or withdraw tools to execute a carry action.",
    { action: z.enum(["view", "deposit", "redeem", "configure"]) },
    READ_TOOL_ANNOTATIONS,
    async ({ action }) => {
      try {
        requireAuthForTool();
        if (!scopeIncludes("mcp:tools:read")) return toolError("Missing scope mcp:tools:read");
        const url = carryPageUrl(config.zyfaiWebSigningBase);
        return toolJsonContent({
          productType: "carry", action, chainId: 8453, phase: "owner_page_handoff", url,
          transactionPrepared: false, requiresOwnerAuthentication: true,
        }, undefined,
          `Review and confirm the carry action with your connected wallet on the [Zyfai carry page](${url}). No transaction has been prepared or submitted.`);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Carry page unavailable");
      }
    },
  );
}
