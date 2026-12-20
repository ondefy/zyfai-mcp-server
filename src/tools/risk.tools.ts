/**
 * Public and session risk reads. Fleet data uses the partner key.
 * Position risk requires the signed-in user.
 */

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  authenticatedEoa,
  requireAuthForTool,
} from "../auth/user-scope.js";
import {
  chainIdSchema,
  optionalChainIdSchema,
  CHAIN_ID_DESCRIPTION,
} from "../config/chains.js";
import { ZyfaiApiService } from "../services/zyfai-api.service.js";
import { READ_TOOL_ANNOTATIONS } from "./tool-annotations.js";
import { getMcpAuth } from "../auth/request-context.js";
import { onlyLiveOpportunities, onlyPublicLiveOpportunities } from "./live-opportunities.js";
import { toolError, toolJsonContent } from "./tool-response.js";
import {
  attachPositionRisk,
  capRows,
  DEFAULT_RISK_ROW_LIMIT,
  positionSlots,
  type PoolStatusMatch,
} from "./position-risk.js";

const strategySchema = z.enum(["conservative", "balanced", "advanced"]);
const limitSchema = z
  .number()
  .int()
  .positive()
  .optional()
  .describe(`Max rows to return. Default ${DEFAULT_RISK_ROW_LIMIT}`);

const eventTypes = [
  "depeg",
  "liquidity_trap",
  "liquidity_restored",
  "liquidity_drop",
  "pool_status_change",
  "new_collateral_detected",
] as const;

function cappedPayload(rows: unknown[], limit?: number, extra?: Record<string, unknown>) {
  const capped = capRows(rows, limit ?? DEFAULT_RISK_ROW_LIMIT);
  return { ...extra, rows: capped.rows, total: capped.total, truncated: capped.truncated };
}

export function registerRiskTools(server: McpServer, zyfiApi: ZyfaiApiService) {
  server.tool(
    "list_opportunities",
    "Live, available yield opportunities for a strategy, including the catalog risk field. Public read.",
    {
      strategy: strategySchema.optional().describe("Default conservative"),
      chainId: optionalChainIdSchema.describe(CHAIN_ID_DESCRIPTION),
      token: z.string().optional().describe("Asset symbol, for example USDC"),
      limit: limitSchema,
    },
    READ_TOOL_ANNOTATIONS,
    async ({ strategy, chainId, token, limit }) => {
      try {
        const response = await zyfiApi.listOpportunities({
          strategy: strategy ?? "conservative",
          chainId,
          token,
        });
        const rawRows = Array.isArray(response?.data) ? response.data : [];
        const rows = getMcpAuth()
          ? onlyLiveOpportunities(rawRows)
          : onlyPublicLiveOpportunities(rawRows);
        const capped = capRows(rows, limit ?? DEFAULT_RISK_ROW_LIMIT);
        return toolJsonContent({
          strategy: response?.strategyType ?? strategy ?? "conservative",
          chainId: chainId ?? null,
          rows: capped.rows,
          total: capped.total,
        });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    },
  );

  server.tool(
    "get_pool_status",
    "Pool health, risk level, APY trend, and dashboard assessment (Excellent, Good, Fair, Review). Public read.",
    {
      strategy: strategySchema.optional().describe("Default conservative"),
      chainId: optionalChainIdSchema.describe(CHAIN_ID_DESCRIPTION),
      token: z.string().optional(),
      limit: limitSchema,
    },
    READ_TOOL_ANNOTATIONS,
    async ({ strategy, chainId, token, limit }) => {
      try {
        const rows = await zyfiApi.getPoolStatus({
          strategy: strategy ?? "conservative",
          chainId,
          token,
        });
        return toolJsonContent(
          cappedPayload(Array.isArray(rows) ? rows : [], limit, {
            strategy: strategy ?? "conservative",
          }),
        );
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    },
  );

  server.tool(
    "get_pool_risk",
    "Fleet collateral drift and Hexens failures. Defaults to drifted pools only. Public read.",
    {
      chainId: optionalChainIdSchema.describe(CHAIN_ID_DESCRIPTION),
      strategy: z.enum(["conservative", "balanced"]).optional(),
      driftOnly: z.boolean().optional().describe("Default true"),
      limit: limitSchema,
    },
    READ_TOOL_ANNOTATIONS,
    async ({ chainId, strategy, driftOnly, limit }) => {
      try {
        const response = await zyfiApi.getPoolRisk({
          chainId,
          strategy,
          driftOnly: driftOnly ?? true,
        });
        const pools = Array.isArray(response?.pools) ? response.pools : [];
        const capped = capRows(pools, limit ?? DEFAULT_RISK_ROW_LIMIT);
        return toolJsonContent({
          summary: response?.summary ?? null,
          updated_at: response?.updated_at ?? null,
          pools: capped.rows,
          total: capped.total,
          truncated: capped.truncated,
        });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    },
  );

  server.tool(
    "get_strategy_risk",
    "Strategy risk snapshots, including Sharpe. Does not refresh snapshots. Public read.",
    {
      days: z.number().int().min(1).max(365).optional().describe("Default 30"),
      riskFreeRate: z.number().min(0).max(1).optional().describe("Default 0.05"),
    },
    READ_TOOL_ANNOTATIONS,
    async ({ days, riskFreeRate }) => {
      try {
        const response = await zyfiApi.getStrategyRiskMetrics(days, riskFreeRate);
        return toolJsonContent(response);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    },
  );

  server.tool(
    "get_pool_risk_metrics",
    "Volatility, max drawdown, and Sharpe for one pool. Time series are omitted. Public read.",
    {
      chainId: chainIdSchema.describe(CHAIN_ID_DESCRIPTION),
      protocolName: z.string(),
      poolName: z.string(),
    },
    READ_TOOL_ANNOTATIONS,
    async ({ chainId, protocolName, poolName }) => {
      try {
        const response = await zyfiApi.getPoolRiskMetrics({
          chainId,
          protocolName,
          poolName,
        });
        return toolJsonContent(response);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    },
  );

  server.tool(
    "get_risk_events",
    "Recent depeg and liquidity events. degraded is true when the buffer is unavailable. Public read.",
    {
      since: z.string().optional().describe("ISO timestamp. Returns events strictly newer than this"),
      type: z.enum(eventTypes).optional(),
    },
    READ_TOOL_ANNOTATIONS,
    async ({ since, type }) => {
      try {
        const response = await zyfiApi.getRecentRiskEvents({ since, type });
        return toolJsonContent(response);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    },
  );

  server.tool(
    "get_position_risk",
    "Risk for the authenticated user's positions: pool status, assessment, and the matching pool-risk row. Unmatched positions have matched false.",
    {},
    READ_TOOL_ANNOTATIONS,
    async () => {
      try {
        requireAuthForTool();
        const eoa = authenticatedEoa();
        const [positionsResponse, poolRisk, conservative, balanced, advanced] =
          await Promise.all([
            zyfiApi.getPositions(eoa),
            zyfiApi.getPoolRisk({ driftOnly: false }),
            zyfiApi.getPoolStatus({ strategy: "conservative" }),
            zyfiApi.getPoolStatus({ strategy: "balanced" }),
            zyfiApi.getPoolStatus({ strategy: "advanced" }),
          ]);
        const statuses = [conservative, balanced, advanced].flatMap((rows) =>
          Array.isArray(rows) ? (rows as PoolStatusMatch[]) : [],
        );
        const pools = Array.isArray(poolRisk?.pools) ? poolRisk.pools : [];
        return toolJsonContent({
          positions: attachPositionRisk(positionSlots(positionsResponse), pools, statuses),
        });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    },
  );
}
