import { expect, it } from "vitest";
import { ZyfaiSDK } from "@zyfai/sdk";
import {
  INTEGRATION_SMOKE_USDC,
  authorizeIntegrationMcpSession,
  connectIntegrationMcpClient,
  describeIntegrationSuite,
  fundIntegrationFreshUser,
  integrationManualUsdcTargets,
  integrationUserSdkConfig,
  logIntegrationEvidence,
  parseMcpToolJson,
  prepareIntegrationWriteServer,
  readIntegrationApiKey,
  startIntegrationMcpServer,
  waitForSdkPool,
} from "./utils.js";

const CHAIN_ID = 8453;

type SettingsRow = {
  assetType: string;
  opportunityRebalanceEnabled?: boolean;
  targets?: {
    pool: string;
    protocolId: string;
    weightBps: number;
    chainId: number;
  }[];
};

describeIntegrationSuite(
  "manual-allocation",
  {
    spendProfile: "spends_funds",
    credentialGate: "fresh_user",
    timeout: 900_000,
  },
  () => {
    it("allocates real USDC through MCP, then reallocates by saving a new target", async () => {
      prepareIntegrationWriteServer();
      const apiKey = readIntegrationApiKey();
      if (!apiKey) {
        throw new Error("missing integration API key");
      }
      const catalog = new ZyfaiSDK(integrationUserSdkConfig(apiKey));
      const [firstPool, secondPool] = await integrationManualUsdcTargets(catalog);
      const user = await fundIntegrationFreshUser(`manual-allocation-mcp-${Date.now()}`);
      const sdk = new ZyfaiSDK(integrationUserSdkConfig(user.apiKey));
      const owner = await sdk.connectAccount(user.privateKey, CHAIN_ID);
      const accessToken = await authorizeIntegrationMcpSession(user.privateKey);
      const { baseUrl, close } = await startIntegrationMcpServer();
      const client = await connectIntegrationMcpClient(baseUrl, accessToken);

      try {
        const firstSave = parseMcpToolJson<{
          result: { success: boolean };
          settings: SettingsRow[];
        }>(
          await client.callTool({
            name: "set_manual_allocation",
            arguments: {
              assetType: "usdc",
              targets: [firstPool],
            },
          }),
        );
        const firstRow = firstSave.settings.find((row) => row.assetType === "usdc");
        expect(firstSave.result.success).toBe(true);
        expect(firstRow?.opportunityRebalanceEnabled).toBe(false);
        expect(firstRow?.targets).toEqual([
          expect.objectContaining({
            pool: firstPool.pool,
            protocolId: firstPool.protocolId,
            weightBps: 10_000,
          }),
        ]);

        const sent = await sdk.sendDeposit(
          owner,
          CHAIN_ID,
          INTEGRATION_SMOKE_USDC.toString(),
          "USDC",
        );
        expect(sent.success).toBe(true);
        const credited = await sdk.waitForDepositCredit(sent.registration.id, CHAIN_ID);
        expect(credited.balanceCredited).toBe(true);
        const firstPosition = await waitForSdkPool(sdk, owner, firstPool.pool);

        const secondSave = parseMcpToolJson<{
          settings: SettingsRow[];
        }>(
          await client.callTool({
            name: "set_manual_allocation",
            arguments: {
              assetType: "usdc",
              targets: [secondPool],
            },
          }),
        );
        const readBack = parseMcpToolJson<SettingsRow[]>(
          await client.callTool({ name: "get_settings", arguments: {} }),
        );
        const secondRow = readBack.find((row) => row.assetType === "usdc");
        expect(secondSave.settings.find((row) => row.assetType === "usdc")?.targets?.[0]?.pool).toBe(
          secondPool.pool,
        );
        expect(secondRow?.opportunityRebalanceEnabled).toBe(false);
        expect(secondRow?.targets).toEqual([
          expect.objectContaining({
            pool: secondPool.pool,
            protocolId: secondPool.protocolId,
            weightBps: 10_000,
          }),
        ]);

        const secondPosition = await waitForSdkPool(sdk, owner, secondPool.pool);

        logIntegrationEvidence("manual-allocation", {
          chainId: CHAIN_ID,
          userAddress: owner,
          smartWallet: sent.smartWallet,
          depositTxHash: sent.txHash,
          amount: INTEGRATION_SMOKE_USDC.toString(),
          firstPool: firstPool.pool,
          secondPool: secondPool.pool,
          firstPositionMs: firstPosition.elapsedMs,
          secondPositionMs: secondPosition.elapsedMs,
        });
      } finally {
        await client.close();
        await close();
      }
    });
  },
);
