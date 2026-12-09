import {
  DEFAULT_RELAY_SLIPPAGE_BPS,
  MAX_RELAY_SLIPPAGE_BPS,
  getManagedAssets,
} from "@zyfai/sdk";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  requireMcpAuth,
  scopeAllowsPrepareDeposit,
  scopeIncludes,
} from "../auth/request-context.js";
import {
  authenticatedEoa,
  requireAuthForTool,
} from "../auth/user-scope.js";
import { executionChainIdSchema } from "../config/chains.js";
import {
  publicStrategySchema,
  publicTierToSdk,
} from "../config/strategies.js";
import {
  chatLabelFromClientId,
  consumeDepositIntent,
  depositIntentRegistrationMismatch,
} from "../services/deposit-intent.js";
import {
  applyNonStrategyProfileUpdates,
  applyStrategyWithProtocols,
  assertNoStrategyWithExplicitProtocols,
} from "../services/apply-strategy-settings.js";
import { runPrepareDeposit } from "../services/prepare-deposit.js";
import type { ZyfaiApiService } from "../services/zyfai-api.service.js";
import {
  WRITE_DEPOSIT_ANNOTATIONS,
  WRITE_DESTRUCTIVE_ANNOTATIONS,
} from "./tool-annotations.js";
import { amountAsset, humanAmountToLeastUnits, speakDeposit } from "./plain-reply.js";
import { toolError, toolJsonContent } from "./tool-response.js";

const depositAssetSchema = z.enum(["USDC", "WETH", "EURC", "NVDAc"]);
const strategySchema = publicStrategySchema;

const withdrawToolSchema = {
  chainId: executionChainIdSchema,
  asset: depositAssetSchema.optional(),
  amount: z
    .string()
    .optional()
    .describe("Partial withdrawal amount in least units; omit for full"),
};

const withdrawToolDescription =
  "Withdraw funds from the user's Zyfai smart wallet to the owner's address using the existing Zyfai withdrawal backend. Omit amount for a full withdrawal on the chain. The response may include lifecycle.id; poll get_withdraw_status or call wait_for_withdraw_settlement then wait_for_withdraw_complete for async vault legs.";

async function runWithdrawTool(
  zyfiApi: ZyfaiApiService,
  chainId: z.infer<typeof executionChainIdSchema>,
  asset?: z.infer<typeof depositAssetSchema>,
  amount?: string,
) {
  requireAuthForTool();
  if (
    !scopeIncludes("mcp:tools:write:withdraw") &&
    !scopeIncludes("mcp:tools:write:deposit")
  ) {
    return toolError("Missing scope mcp:tools:write:deposit");
  }
  const eoa = authenticatedEoa();
  const result = await zyfiApi.withdrawFunds(eoa, chainId, amount, asset);
  return toolJsonContent(result, "Withdrawal requested");
}

/** Financial write tools (opt-in via MCP_WRITE_TOOLS_ENABLED). */
export function registerAgentWriteTools(
  server: McpServer,
  zyfiApi: ZyfaiApiService,
) {
  const prepareDepositSchema = {
    chainId: executionChainIdSchema.describe(
      "Chain the collateral should arrive on",
    ),
    amount: z
      .string()
      .describe(
        "Amount of the asset. 10 means 10 USDC. When spendToken is set, this is the amount of that token.",
      ),
    asset: depositAssetSchema.describe(
      "Collateral that should land in the Zyfai wallet",
    ),
    spendToken: z
      .string()
      .optional()
      .describe(
        "Token the wallet spends when it does not already hold the collateral. A contract address, a collateral symbol, or ETH. Omit to transfer the collateral.",
      ),
    spendChainId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Chain the spend token is on. Defaults to chainId"),
  };

  server.tool(
    "prepare_deposit",
    `Prepare a deposit. Speak only the reply: the amount, the chain, and a markdown link labeled "Sign the deposit". Omit spendToken when the wallet already holds the collateral. The page uses the default slippage of ${DEFAULT_RELAY_SLIPPAGE_BPS} basis points (maximum ${MAX_RELAY_SLIPPAGE_BPS}).`,
    prepareDepositSchema,
    WRITE_DEPOSIT_ANNOTATIONS,
    async ({ chainId, amount, asset, spendToken, spendChainId }) => {
      try {
        requireAuthForTool();
<<<<<<< HEAD
        if (
          !(requireMcpAuth().clientId === "zyfai-in-app" &&
            scopeIncludes("mcp:tools:write:prepare-deposit")) &&
          !scopeIncludes("mcp:tools:write:deposit")
        ) {
=======
        if (!scopeAllowsPrepareDeposit()) {
>>>>>>> origin/main
          return toolError("Missing scope mcp:tools:write:prepare-deposit");
        }
        const eoa = authenticatedEoa();
        const leastUnits = humanAmountToLeastUnits(
          amount,
          amountAsset(asset, spendToken),
        );
        const payload = await runPrepareDeposit(zyfiApi, {
          userAddress: eoa,
          chainId,
          amount: leastUnits,
          asset,
          spendToken,
          spendChainId,
          clientLabel: chatLabelFromClientId(requireMcpAuth().clientId),
        });
        return toolJsonContent(
          payload,
          undefined,
          speakDeposit({
            amount,
            asset,
            chainId,
            signingUrl: payload.signingUrl,
          }),
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );

  server.tool(
    "register_deposit",
    "Tell Zyfai the user funded their Zyfai wallet with this signed transfer. Use after prepare_deposit when the signing page did not complete registration.",
    {
      actionId: z.string().describe("From prepare_deposit only"),
      chainId: executionChainIdSchema,
      txHash: z.string(),
      amount: z.string().describe("Amount in least units"),
      asset: depositAssetSchema,
      tokenAddress: z.string().optional(),
      waitForCredit: z.boolean().optional().default(true),
    },
    WRITE_DEPOSIT_ANNOTATIONS,
    async ({
      actionId,
      chainId,
      txHash,
      amount,
      asset,
      tokenAddress,
      waitForCredit,
    }) => {
      try {
        requireAuthForTool();
        if (!scopeIncludes("mcp:tools:write:deposit")) {
          return toolError("Missing scope mcp:tools:write:deposit");
        }
        const existing = await zyfiApi.getAgentDepositIntentStatus(actionId);
        const intent = existing.data;
        if (intent.status === "completed" && intent.depositId) {
          const payload: Record<string, unknown> = {
            intent,
            actionId,
          };
          if (waitForCredit) {
            payload.credited = await zyfiApi.waitForDepositCredit(
              intent.depositId,
              chainId,
            );
          }
          return toolJsonContent(payload, "Deposit already registered");
        }
        const mismatch = depositIntentRegistrationMismatch(
          intent,
          chainId,
          asset,
          amount,
        );
        if (mismatch) {
          return toolError(mismatch);
        }
        const logged = await zyfiApi.logDeposit(
          chainId,
          txHash,
          amount,
          tokenAddress,
        );
        const depositId = logged.deposit?.id;
        if (!depositId) {
          return toolError("Deposit was not accepted by the execution API");
        }
        const consumed = await consumeDepositIntent(zyfiApi, actionId, {
          chainId,
          asset,
          amount,
          txHash,
          depositId,
        });
        if (waitForCredit) {
          const credited = await zyfiApi.waitForDepositCredit(
            depositId,
            chainId,
          );
          return toolJsonContent(
            { logged, credited, actionId, intent: consumed },
            "Deposit registered",
          );
        }
        return toolJsonContent(
          { logged, actionId, intent: consumed },
          "Deposit registered",
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );

  server.tool(
    "register_withdraw",
    withdrawToolDescription,
    withdrawToolSchema,
    WRITE_DEPOSIT_ANNOTATIONS,
    async ({ chainId, asset, amount }) => {
      try {
        return await runWithdrawTool(zyfiApi, chainId, asset, amount);
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );

  server.tool(
    "withdraw",
    withdrawToolDescription,
    withdrawToolSchema,
    WRITE_DESTRUCTIVE_ANNOTATIONS,
    async ({ chainId, asset, amount }) => {
      try {
        return await runWithdrawTool(zyfiApi, chainId, asset, amount);
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );

  const setStrategySchema = {
    strategy: strategySchema,
    asset: depositAssetSchema.optional(),
    chains: z.array(executionChainIdSchema).optional(),
  };

  async function runSetStrategy(
    strategy: z.infer<typeof strategySchema>,
    asset?: z.infer<typeof depositAssetSchema>,
    chains?: z.infer<typeof executionChainIdSchema>[],
  ) {
    requireAuthForTool();
    if (!scopeIncludes("mcp:tools:write:configure")) {
      return toolError("Missing scope mcp:tools:write:configure");
    }
    await applyStrategyWithProtocols(zyfiApi, {
      strategy: publicTierToSdk(strategy),
      asset,
      chains,
    });
    const settings = await zyfiApi.getAssetTypeSettings();
    return toolJsonContent(settings, "Strategy updated with matching protocols");
  }

  server.tool(
    "set_strategy",
    "Change the user's yield strategy (conservative, balanced, or advanced) and auto-select protocols for that tier. Omit asset to apply to all SDK-managed assets. Do not pass protocol IDs.",
    setStrategySchema,
    WRITE_DESTRUCTIVE_ANNOTATIONS,
    async ({ strategy, asset, chains }) => {
      try {
        return await runSetStrategy(strategy, asset, chains);
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );

  server.tool(
    "update_settings",
    "Update Zyfai management settings. When strategy is set, matching protocols are auto-selected (omit asset to update all managed assets). Do not pass protocols together with strategy; use protocols only for manual advanced tuning without strategy.",
    {
      asset: depositAssetSchema.optional(),
      strategy: strategySchema.optional(),
      chains: z.array(executionChainIdSchema).optional(),
      protocols: z.array(z.string()).optional(),
      autoSelectProtocols: z.boolean().optional(),
    },
    WRITE_DESTRUCTIVE_ANNOTATIONS,
    async ({ strategy, chains, asset, protocols, autoSelectProtocols }) => {
      try {
        requireAuthForTool();
        if (!scopeIncludes("mcp:tools:write:configure")) {
          return toolError("Missing scope mcp:tools:write:configure");
        }

        assertNoStrategyWithExplicitProtocols(strategy, protocols);

        if (strategy !== undefined) {
          await applyStrategyWithProtocols(zyfiApi, {
            strategy: publicTierToSdk(strategy),
            asset,
            chains,
          });
        } else {
          const profileAsset = asset ?? "USDC";
          await applyNonStrategyProfileUpdates(zyfiApi, {
            asset: profileAsset,
            chains,
            protocols,
            autoSelectProtocols,
          });
        }

        if (strategy !== undefined && autoSelectProtocols !== undefined) {
          const assets = asset ? [asset] : getManagedAssets();
          for (const profileAsset of assets) {
            await applyNonStrategyProfileUpdates(zyfiApi, {
              asset: profileAsset,
              autoSelectProtocols,
            });
          }
        }

        const settings = await zyfiApi.getAssetTypeSettings();
        return toolJsonContent(settings, "Settings updated");
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );

  server.tool(
    "set_manual_allocation",
    "Turn opportunity rebalancing off for one asset and allocate that asset's whole balance. Percentages are per chain and sum to 10000 basis points. The switch covers the whole asset: do not pass an amount, a receiver, or a user address. A suspended vault stays idle until the user saves again.",
    setManualAllocationSchema,
    WRITE_DESTRUCTIVE_ANNOTATIONS,
    async ({ assetType, targets }) => {
      try {
        requireAuthForTool();
        if (!scopeIncludes("mcp:tools:write:configure")) {
          return toolError("Missing scope mcp:tools:write:configure");
        }
        const result = await zyfiApi.setManualAllocation({
          assetType,
          targets,
        });
        const settings = await zyfiApi.getAssetTypeSettings();
        return toolJsonContent({ result, settings }, "Manual allocation saved");
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );

  server.tool(
    "resume_opportunity_rebalance",
    "Turn opportunity rebalancing back on for one asset and delete its manual targets. Do not pass a user address.",
    resumeOpportunityRebalanceSchema,
    WRITE_DESTRUCTIVE_ANNOTATIONS,
    async ({ assetType }) => {
      try {
        requireAuthForTool();
        if (!scopeIncludes("mcp:tools:write:configure")) {
          return toolError("Missing scope mcp:tools:write:configure");
        }
        const result = await zyfiApi.resumeOpportunityRebalance(assetType);
        const settings = await zyfiApi.getAssetTypeSettings();
        return toolJsonContent(
          { result, settings },
          "Opportunity rebalancing resumed",
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : "Unknown error",
        );
      }
    },
  );
}

<<<<<<< HEAD
=======
const manualAssetTypeSchema = z.enum([
  "usdc",
  "eth",
  "eurc",
  "usdt",
  "pyusd",
  "nvdac",
]);

export const setManualAllocationSchema = {
  assetType: manualAssetTypeSchema.describe(
    "Asset the allocation covers. The whole balance of this asset is included.",
  ),
  targets: z
    .array(
      z.object({
        chainId: executionChainIdSchema,
        protocolId: z.string().uuid(),
        pool: z.string().min(1),
        weightBps: z
          .number()
          .int()
          .positive()
          .describe("Share of this chain in basis points. Chain shares sum to 10000."),
      }),
    )
    .min(1),
};

export const resumeOpportunityRebalanceSchema = {
  assetType: manualAssetTypeSchema,
};
>>>>>>> origin/main
