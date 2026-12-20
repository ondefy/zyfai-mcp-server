/**
 * Zyfai SDK Service
 * Per-request SDK instances for authenticated MCP tool calls.
 */

import {
  ZyfaiSDK,
  getDataApiBaseUrl,
  getExecutionApiBaseUrl,
  type SDKConfig,
  type SupportedChainId,
} from "@zyfai/sdk";

declare module "@zyfai/sdk" {
  interface ZyfaiSDK {
    setManualAllocation(request: {
      assetType: string;
      targets: {
        chainId: number;
        protocolId: string;
        pool: string;
        weightBps: number;
      }[];
    }): Promise<{ success: true }>;
    resumeOpportunityRebalance(request: {
      assetType: string;
    }): Promise<{ success: true }>;
    getAdvancedPoolStatus(chainId?: number, asset?: string): Promise<unknown>;
    getPoolRisk(options?: {
      chainId?: number;
      strategy?: "safe" | "degen";
      driftOnly?: boolean;
    }): Promise<{
      summary?: unknown;
      updated_at?: string;
      pools?: Array<Record<string, unknown>>;
    }>;
    getStrategyRiskMetrics(days?: number, riskFreeRate?: number): Promise<unknown>;
    getPoolRiskMetrics(params: {
      chainId: number;
      protocolName: string;
      poolName: string;
    }): Promise<unknown>;
    getRecentRiskEvents(options?: { since?: string; type?: string }): Promise<unknown>;
  }
}
import type {
  CustomizationConfig,
  SimulateBestPositionsParams,
  Strategy,
  SupportedAsset,
  UpdateUserProfileRequest,
} from "@zyfai/sdk";
import { config } from "../config/env.js";
import { DEFAULT_PARTNER_RESERVED_POOLS, onlyPartnerAllowedLiveOpportunities, onlyPublicLiveOpportunities, type PartnerReservedPool } from "../tools/live-opportunities.js";
import { discoverCarry, type CarryStrategy } from "./carry.js";
import { exchangeMcpSessionCredential } from "../auth/session-credential.js";
import { getMcpAuth, requireMcpAuth, scopeIncludes } from "../auth/request-context.js";
import { streamBipEndpoint, type BipStreamOptions } from "./bip-stream.js";

// Compatibility bridge while the SDK capability release is pending. The server
// keeps its current frozen lockfile and does not advertise unavailable tools.
type BipChatInput = {
  message: string;
  history?: { role: "user" | "assistant"; text: string }[];
  clientCorrelationId?: string;
};
type BipThesisInput = { proposal: string; horizon: string; entryDate?: string | null };
type BipConsultInput = BipThesisInput & { agent: string };
type BipSdkCapabilities = {
  chat?(input: BipChatInput): Promise<unknown>;
  listAgents(): Promise<unknown>;
  consultSpecialist(input: BipConsultInput): Promise<unknown>;
  reviewThesis(input: BipThesisInput): Promise<unknown>;
};

function isBipCapabilities(value: unknown): value is BipSdkCapabilities {
  if (typeof value !== "object" || value === null) return false;
  const methods = value as Record<string, unknown>;
  return ["listAgents", "consultSpecialist", "reviewThesis"]
    .every((name) => typeof methods[name] === "function");
}

/** The SDK adds Bip as a prototype getter. Old installed versions stay unchanged. */
export function supportsBipSdk(): boolean {
  return typeof Object.getOwnPropertyDescriptor(ZyfaiSDK.prototype, "bip")?.get === "function";
}

/** Older SDKs may support specialist tools but not chat. */
export function supportsBipChatSdk(): boolean {
  return supportsBipSdk() &&
    "BIP_CHAT_API_VERSION" in ZyfaiSDK && ZyfaiSDK.BIP_CHAT_API_VERSION === 1;
}

export class ZyfaiApiService {
  private readonly baseConfig: SDKConfig;

  constructor() {
    const apiKey = config.zyfiApiKey || "placeholder-key-for-testing";
    if (!config.zyfiApiKey) {
      console.warn("\n WARNING: ZYFAI_API_KEY not set. API calls will fail.");
    }
    this.baseConfig = buildSdkConfig(apiKey);
  }

  /** Anonymous SDK (public/partner-key reads only). */
  getPublicSDK(): ZyfaiSDK {
    return new ZyfaiSDK(this.baseConfig);
  }

  /** SDK bound to the current MCP user's Zyfai JWT (via server-side session exchange). */
  async getAuthenticatedSDK(): Promise<ZyfaiSDK> {
    const auth = requireMcpAuth();
    const accessToken = await exchangeMcpSessionCredential(auth.mcpAccessToken);
    const sdk = ZyfaiSDK.forUser(this.baseConfig, {
      accessToken,
      userId: auth.userId,
      eoa: auth.eoa as `0x${string}`,
      channel: "agent",
    });
    return sdk;
  }

  private async sdkForUserScoped(): Promise<ZyfaiSDK> {
    return this.getAuthenticatedSDK();
  }

  private async bipForUser(): Promise<BipSdkCapabilities> {
    if (!scopeIncludes("mcp:tools:read")) {
      throw new Error("Missing scope mcp:tools:read");
    }
    const sdk = await this.sdkForUserScoped();
    const bip: unknown = "bip" in sdk ? sdk.bip : undefined;
    if (!isBipCapabilities(bip)) {
      throw new Error("Bip SDK capabilities are unavailable");
    }
    return bip;
  }

  private async streamBipIfRequested<T>(
    path: string,
    body: unknown,
    options?: BipStreamOptions,
  ): Promise<{ supported: true; result: T } | { supported: false }> {
    if (!options?.onProgress) return { supported: false };
    const auth = requireMcpAuth();
    if (!scopeIncludes("mcp:tools:read")) {
      throw new Error("Missing scope mcp:tools:read");
    }
    const accessToken = await exchangeMcpSessionCredential(auth.mcpAccessToken);
    const baseUrl = config.executionApiUrl ?? getExecutionApiBaseUrl(config.backendEnvironment);
    return streamBipEndpoint<T>({
      baseUrl,
      path,
      accessToken,
      body,
      signal: options.signal,
      onProgress: options.onProgress,
    });
  }

  async chatWithBip(input: BipChatInput, options?: BipStreamOptions) {
    const streamed = await this.streamBipIfRequested("/api/v1/bip/turn/stream", input, options);
    if (streamed.supported) return streamed.result;
    const bip = await this.bipForUser();
    if (typeof bip.chat !== "function") {
      throw new Error("Bip chat SDK capability is unavailable");
    }
    return bip.chat(input);
  }

  async listBipAgents() {
    return (await this.bipForUser()).listAgents();
  }

  async consultBipSpecialist(input: BipConsultInput, options?: BipStreamOptions) {
    const streamed = await this.streamBipIfRequested("/api/v1/bip/consult/stream", input, options);
    if (streamed.supported) return streamed.result;
    return (await this.bipForUser()).consultSpecialist(input);
  }

  async reviewBipThesis(input: BipThesisInput, options?: BipStreamOptions) {
    const streamed = await this.streamBipIfRequested("/api/v1/bip/review-thesis/stream", input, options);
    if (streamed.supported) return streamed.result;
    return (await this.bipForUser()).reviewThesis(input);
  }

  // --- Public reads (partner key) ---

  async getAvailableProtocols(chainId: SupportedChainId) {
    return this.getPublicSDK().getAvailableProtocols(chainId);
  }

  private partnerReservedPoolsCache: {
    expiresAt: number;
    pools: readonly PartnerReservedPool[];
  } | null = null;

  private async getPartnerReservedPools(): Promise<readonly PartnerReservedPool[]> {
    const now = Date.now();
    if (
      this.partnerReservedPoolsCache &&
      this.partnerReservedPoolsCache.expiresAt > now
    ) {
      return this.partnerReservedPoolsCache.pools;
    }
    const base = (
      config.executionApiUrl ||
      config.mcpAuthorizationServer ||
      "https://api.zyf.ai"
    ).replace(/\/+$/, "");
    try {
      const response = await fetch(
        base + "/api/v1/customization/partner-reserved-pools",
        { signal: AbortSignal.timeout(3000) },
      );
      if (response.ok) {
        const body = (await response.json()) as unknown;
        if (Array.isArray(body)) {
          const parsed: PartnerReservedPool[] = body
            .filter(
              (item): item is { protocol: string; pool: string } =>
                Boolean(item) &&
                typeof item === "object" &&
                typeof (item as { protocol?: unknown }).protocol === "string" &&
                typeof (item as { pool?: unknown }).pool === "string",
            )
            .map((item) => ({ protocol: item.protocol, pool: item.pool }));
          this.partnerReservedPoolsCache = {
            expiresAt: now + 5 * 60_000,
            pools: parsed,
          };
          return parsed;
        }
      }
    } catch {
      // Fail closed to the built-in partner-reserved baseline list.
    }
    return DEFAULT_PARTNER_RESERVED_POOLS;
  }

  private async getAuthenticatedPartnerPools(): Promise<readonly PartnerReservedPool[] | null> {
    if (!getMcpAuth() || !scopeIncludes("mcp:tools:read")) {
      return null;
    }
    try {
      const details = (await this.getUserDetails("USDC")) as {
        partnerPools?: unknown;
        user?: { partnerPools?: unknown };
      };
      const raw = details?.partnerPools ?? details?.user?.partnerPools;
      if (!Array.isArray(raw) || raw.length === 0) return null;
      const parsed: PartnerReservedPool[] = raw
        .filter(
          (item): item is { protocol: string; pool: string } =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof (item as { protocol?: unknown }).protocol === "string" &&
            typeof (item as { pool?: unknown }).pool === "string",
        )
        .map((item) => ({ protocol: item.protocol, pool: item.pool }));
      return parsed.length > 0 ? parsed : null;
    } catch {
      return null;
    }
  }

  private async filterOpportunitiesForCaller<T>(response: T): Promise<T> {
    const partnerPools = await this.getAuthenticatedPartnerPools();
    if (partnerPools) {
      return onlyPartnerAllowedLiveOpportunities(response, partnerPools);
    }
    const reservedPools = await this.getPartnerReservedPools();
    return onlyPublicLiveOpportunities(response, reservedPools);
  }

  async getConservativeOpportunities(chainId?: SupportedChainId) {
    const response = await this.getPublicSDK().getConservativeOpportunities(
      chainId,
      undefined,
      "live",
    );
    return this.filterOpportunitiesForCaller(response);
  }

  async getAggressiveOpportunities(chainId?: SupportedChainId) {
    const response = await this.getPublicSDK().getAggressiveOpportunities(
      chainId,
      undefined,
      "live",
    );
    return this.filterOpportunitiesForCaller(response);
  }

  async getCarryOpportunities(params: { ltv: number; strategy: CarryStrategy }) {
    return discoverCarry(this.getPublicSDK(), params);
  }

  async listOpportunities(params: {
    strategy: "conservative" | "balanced" | "advanced";
    chainId?: SupportedChainId;
    token?: string;
  }) {
    const sdk = this.getPublicSDK();
    const response =
      params.strategy === "balanced"
        ? await sdk.getBalancedOpportunities(params.chainId, params.token, "live")
        : params.strategy === "advanced"
          ? await sdk.getAdvancedOpportunities(params.chainId, params.token, "live")
          : await sdk.getConservativeOpportunities(
              params.chainId,
              params.token,
              "live",
            );
    return this.filterOpportunitiesForCaller(response);
  }

  async getPoolStatus(params: {
    strategy: "conservative" | "balanced" | "advanced";
    chainId?: SupportedChainId;
    token?: string;
  }) {
    const sdk = this.getPublicSDK();
    if (params.strategy === "balanced") {
      return sdk.getAggressivePoolStatus(params.chainId, params.token);
    }
    if (params.strategy === "advanced") {
      return sdk.getAdvancedPoolStatus(params.chainId, params.token);
    }
    return sdk.getConservativePoolStatus(params.chainId, params.token);
  }

  async getPoolRisk(params?: {
    chainId?: SupportedChainId;
    strategy?: "conservative" | "balanced";
    driftOnly?: boolean;
  }) {
    const strategy =
      params?.strategy === "conservative"
        ? "safe"
        : params?.strategy === "balanced"
          ? "degen"
          : undefined;
    return this.getPublicSDK().getPoolRisk({
      chainId: params?.chainId,
      strategy,
      driftOnly: params?.driftOnly,
    });
  }

  async getStrategyRiskMetrics(days?: number, riskFreeRate?: number) {
    return this.getPublicSDK().getStrategyRiskMetrics(days, riskFreeRate);
  }

  async getPoolRiskMetrics(params: {
    chainId: SupportedChainId;
    protocolName: string;
    poolName: string;
  }) {
    return this.getPublicSDK().getPoolRiskMetrics(params);
  }

  async getRecentRiskEvents(options?: { since?: string; type?: string }) {
    return this.getPublicSDK().getRecentRiskEvents(options);
  }

  // --- Authenticated reads ---

  async getPortfolio(userAddress: string) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getPortfolio(userAddress);
  }

  async getPositions(userAddress: string, chainId?: SupportedChainId) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getPositions(userAddress, chainId);
  }

  async getUserDetails(asset?: SupportedAsset) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getUserDetails(asset);
  }

  async simulateBestPositions(params: SimulateBestPositionsParams) {
    const sdk = await this.sdkForUserScoped();
    return sdk.simulateBestPositions(params);
  }

  async getHistory(
    walletAddress: string,
    chainId: SupportedChainId,
    options?: {
      limit?: number;
      offset?: number;
      fromDate?: string;
      toDate?: string;
    },
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getHistory(walletAddress, chainId, options);
  }

  async getFirstTopup(walletAddress: string, chainId: SupportedChainId) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getFirstTopup(walletAddress, chainId);
  }

  async getOnchainEarnings(walletAddress: string) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getOnchainEarnings(walletAddress);
  }

  async getDailyEarnings(
    walletAddress: string,
    startDate?: string,
    endDate?: string,
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getDailyEarnings(walletAddress, startDate, endDate);
  }

  async getDailyApyHistory(
    walletAddress: string,
    days: "7D" | "14D" | "30D" = "7D",
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getDailyApyHistory(walletAddress, days);
  }

  async getRebalanceFrequency(walletAddress: string) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getRebalanceFrequency(walletAddress);
  }

  // --- Writes ---

  async updateUserProfile(request: UpdateUserProfileRequest) {
    const sdk = await this.sdkForUserScoped();
    return sdk.updateUserProfile(request);
  }

  async setAssetStrategy(params: {
    asset: SupportedAsset;
    strategy?: Strategy;
    chains?: SupportedChainId[];
  }) {
    const sdk = await this.sdkForUserScoped();
    return sdk.setAssetStrategy(params);
  }

  async setStrategyWithProtocols(params: {
    strategy: Strategy;
    asset?: SupportedAsset;
    chains?: SupportedChainId[];
  }) {
    const sdk = await this.sdkForUserScoped();
    return sdk.setStrategyWithProtocols(params);
  }

  async customizeBatch(customizations: CustomizationConfig[]) {
    const sdk = await this.sdkForUserScoped();
    return sdk.customizeBatch(customizations);
  }

  async ensureDepositAssetOnChain(params: {
    asset: SupportedAsset;
    chainId: SupportedChainId;
  }) {
    const sdk = await this.sdkForUserScoped();
    const details = await sdk.getUserDetails(params.asset);
    if (details.chains?.includes(params.chainId)) {
      return { applied: false };
    }

    await sdk.setAssetStrategy({
      asset: params.asset,
      chains: [params.chainId],
    });
    const after = await sdk.getUserDetails(params.asset);
    if (!after.chains?.includes(params.chainId)) {
      throw new Error(
        `First-deposit setup did not persist ${params.asset} chain ${params.chainId} configuration.`,
      );
    }
    return { applied: true };
  }

  async prepareDeposit(params: {
    userAddress: string;
    chainId: SupportedChainId;
    amount: string;
    asset: SupportedAsset;
  }) {
    const sdk = await this.sdkForUserScoped();
    return sdk.prepareDeposit(params);
  }

  async withdrawFunds(
    userAddress: string,
    chainId: SupportedChainId,
    amount?: string,
    tokenSymbol?: string,
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.withdrawFunds(userAddress, chainId, amount, tokenSymbol);
  }

  async logDeposit(
    chainId: SupportedChainId,
    txHash: string,
    amount: string,
    tokenAddress?: string,
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.logDeposit(chainId, txHash, amount, tokenAddress);
  }

  async getDepositStatus(depositId: string) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getDepositStatus(depositId);
  }

  async waitForDepositCredit(depositId: string, chainId: SupportedChainId) {
    const sdk = await this.sdkForUserScoped();
    return sdk.waitForDepositCredit(depositId, chainId);
  }

  async waitForDepositPosition(
    depositId: string,
    chainId: SupportedChainId,
    options?: { intervalMs?: number; timeoutMs?: number },
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.waitForDepositPosition(depositId, chainId, options);
  }

  async getWithdrawStatus(withdrawalId: string) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getWithdrawStatus(withdrawalId);
  }

  async waitForWithdrawSettlement(
    withdrawalId: string,
    chainId: SupportedChainId,
    options?: { intervalMs?: number; timeoutMs?: number },
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.waitForWithdrawSettlement(withdrawalId, chainId, options);
  }

  async waitForWithdrawComplete(
    withdrawalId: string,
    chainId: SupportedChainId,
    options?: {
      intervalMs?: number;
      cooldownIntervalMs?: number;
      timeoutMs?: number;
    },
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.waitForWithdrawComplete(withdrawalId, chainId, options);
  }

  async waitForAgentDepositHandover(
    actionId: string,
    chainId: SupportedChainId,
    options?: {
      waitForCredit?: boolean;
      timeoutMs?: number;
    },
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.waitForAgentDepositHandover(actionId, chainId, options);
  }

  async getAssetTypeSettings() {
    const sdk = await this.sdkForUserScoped();
    return sdk.getAssetTypeSettings();
  }

  async setManualAllocation(request: {
    assetType: string;
    targets: {
      chainId: number;
      protocolId: string;
      pool: string;
      weightBps: number;
    }[];
  }) {
    const sdk = await this.sdkForUserScoped();
    return sdk.setManualAllocation(request);
  }

  async resumeOpportunityRebalance(assetType: string) {
    const sdk = await this.sdkForUserScoped();
    return sdk.resumeOpportunityRebalance({ assetType });
  }

  async getAgentDepositIntentStatus(actionId: string) {
    const sdk = await this.sdkForUserScoped();
    return sdk.getAgentDepositIntentStatus(actionId);
  }

  async createAgentDepositIntent(params: {
    chainId: SupportedChainId;
    amount: string;
    asset: SupportedAsset;
  }) {
    const sdk = await this.sdkForUserScoped();
    return sdk.createAgentDepositIntent(params);
  }

  async consumeAgentDepositIntent(
    actionId: string,
    params: {
      chainId: SupportedChainId;
      amount: string;
      asset: SupportedAsset;
      txHash: string;
      depositId: string;
    },
  ) {
    const sdk = await this.sdkForUserScoped();
    return sdk.consumeAgentDepositIntent(actionId, params);
  }
}

function buildSdkConfig(apiKey: string): SDKConfig {
  const env = config.backendEnvironment;
  const executionApiUrl =
    config.executionApiUrl ?? (env ? getExecutionApiBaseUrl(env) : undefined);
  const dataApiUrl =
    config.dataApiUrl ?? (env ? getDataApiBaseUrl(env) : undefined);

  return {
    apiKey,
    ...(executionApiUrl ? { executionApiUrl } : {}),
    ...(dataApiUrl ? { dataApiUrl } : {}),
  };
}
