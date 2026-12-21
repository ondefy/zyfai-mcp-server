import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  type BackendEnvironment,
  ZyfaiSDK,
  getDataApiBaseUrl,
  getDefaultTokenAddress,
  getExecutionApiBaseUrl,
} from "@zyfai/sdk";
import {
  createPublicClient,
  createWalletClient,
  http,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { isAvailableOpportunity } from "../tools/live-opportunities.js";

const INTEGRATION_ENV_PREFIX: Record<BackendEnvironment, string> = {
  local: "LOCAL",
  staging: "STAGING",
  production: "PRODUCTION",
};

function parseIntegrationEnvironment(raw: string | undefined): BackendEnvironment {
  const value = (raw ?? "local").trim().toLowerCase();
  switch (value) {
    case "local":
      return "local";
    case "staging":
    case "stage":
      return "staging";
    case "production":
    case "prod":
      return "production";
    default:
      throw new Error(
        `Invalid ZYFAI_ENV="${raw}" — use local, staging, or production`,
      );
  }
}

/** Backend stack for integration tests (`ZYFAI_ENV`, default `local`). */
export function integrationEnvironment(): BackendEnvironment {
  return parseIntegrationEnvironment(process.env.ZYFAI_ENV);
}

export function integrationEnvPrefix(): string {
  return INTEGRATION_ENV_PREFIX[integrationEnvironment()];
}

export function integrationApiKeyVarName(env?: BackendEnvironment): string {
  const target = env ?? integrationEnvironment();
  return `${INTEGRATION_ENV_PREFIX[target]}_ZYFAI_API_KEY`;
}

export function readIntegrationApiKey(env?: BackendEnvironment): string | undefined {
  const target = env ?? integrationEnvironment();
  const prefixed = process.env[integrationApiKeyVarName(target)]?.trim();
  if (prefixed) {
    return prefixed;
  }
  return process.env.ZYFAI_API_KEY?.trim();
}

export function integrationApiUrls(): {
  executionApiUrl: string;
  dataApiUrl: string;
} {
  const env = integrationEnvironment();
  return {
    executionApiUrl: getExecutionApiBaseUrl(env),
    dataApiUrl: getDataApiBaseUrl(env),
  };
}

const DEFAULT_LOCAL_DATA_API_URL = "https://staging-defiapi.zyf.ai";

/**
 * Called from `setup.ts` and again before in-process server startup.
 */
export function applyIntegrationServerEnv(): void {
  const env = integrationEnvironment();
  process.env.ZYFAI_BACKEND_ENV = env;

  const apiKey = readIntegrationApiKey();
  if (apiKey) {
    process.env.ZYFAI_API_KEY = apiKey;
  }

  if (!process.env.ZYFAI_EXECUTION_API_URL?.trim()) {
    process.env.ZYFAI_EXECUTION_API_URL = integrationApiUrls().executionApiUrl;
  }
  if (!process.env.ZYFAI_DATA_API_URL?.trim()) {
    process.env.ZYFAI_DATA_API_URL =
      env === "local"
        ? DEFAULT_LOCAL_DATA_API_URL
        : integrationApiUrls().dataApiUrl;
  }

  process.env.MCP_AUTH_REQUIRED = "false";
  process.env.MCP_REGISTER_LEGACY_PROTOCOL_TOOLS = "true";
}

export type IntegrationSpendProfile = "readonly" | "spends_funds";

export type IntegrationCredentialGate =
  | "partner_key"
  | "persistent_wallet"
  | "fresh_user";

const PRODUCTION_SPEND_SKIP_REASON =
  "production integration tests must be readonly — this suite spends real funds (use ZYFAI_ENV=staging)";

const PRIVATE_KEY_RE = /^0x[a-fA-F0-9]{64}$/;

export function skipPartnerKeyReason(): string | undefined {
  if (!readIntegrationApiKey()) {
    return `missing ${integrationApiKeyVarName()} (or ZYFAI_API_KEY) — copy env.test.example to .env.test or reuse zyfai-sdk/.env.test`;
  }
  return undefined;
}

export function skipPersistentWalletReason(): string | undefined {
  const partnerReason = skipPartnerKeyReason();
  if (partnerReason) {
    return partnerReason;
  }
  const privateKey = process.env.PRIVATE_KEY?.trim();
  if (!privateKey) {
    return "missing PRIVATE_KEY — copy env.test.example to .env.test";
  }
  if (!PRIVATE_KEY_RE.test(privateKey)) {
    return "PRIVATE_KEY must be a 32-byte hex string (0x...) in .env.test";
  }
  return undefined;
}

export function skipFreshUserReason(): string | undefined {
  const walletReason = skipPersistentWalletReason();
  if (walletReason) {
    return walletReason;
  }
  const adminKey = process.env[`${integrationEnvPrefix()}_SDK_API_KEYS_ADMIN_API_KEY`]?.trim();
  if (!adminKey) {
    return `missing ${integrationEnvPrefix()}_SDK_API_KEYS_ADMIN_API_KEY — required to fund a throwaway user`;
  }
  return undefined;
}

export function skipIntegrationSuiteReason(
  profile: IntegrationSpendProfile,
  credentialReason: string | undefined,
): string | undefined {
  if (credentialReason) {
    return credentialReason;
  }
  if (profile === "spends_funds" && integrationEnvironment() === "production") {
    return PRODUCTION_SPEND_SKIP_REASON;
  }
  return undefined;
}

export function warnIfIntegrationSkipped(
  reason: string | undefined,
  suiteId: string,
): void {
  if (reason) {
    console.warn(`[integration] skip ${suiteId}: ${reason}`);
  }
}

export type IntegrationSuiteOptions = {
  spendProfile: IntegrationSpendProfile;
  /** `partner_key` — public read tools (default). `fresh_user` — funds a throwaway EOA. */
  credentialGate?: IntegrationCredentialGate;
  timeout?: number;
};

export function describeIntegrationSuite(
  suiteId: string,
  options: IntegrationSuiteOptions,
  defineTests: () => void,
): void {
  const gate = options.credentialGate ?? "partner_key";
  const credentialReason =
    gate === "fresh_user"
      ? skipFreshUserReason()
      : gate === "persistent_wallet"
        ? skipPersistentWalletReason()
        : skipPartnerKeyReason();

  const skipReason = skipIntegrationSuiteReason(
    options.spendProfile,
    credentialReason,
  );
  warnIfIntegrationSkipped(skipReason, suiteId);

  const runner = describe.skipIf(skipReason !== undefined);
  if (options.timeout !== undefined) {
    runner(suiteId, { timeout: options.timeout }, defineTests);
  } else {
    runner(suiteId, defineTests);
  }
}

export type IntegrationMcpServer = {
  baseUrl: string;
  close: () => Promise<void>;
};

/**
 * Starts an in-process MCP server on a random port, or uses `MCP_INTEGRATION_BASE_URL`
 * when testing against an already-running instance (e.g. `pnpm dev:watch`).
 */
export async function assertIntegrationExecutionApiReachable(): Promise<void> {
  if (integrationEnvironment() !== "local") {
    return;
  }
  const { executionApiUrl } = integrationApiUrls();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    await fetch(executionApiUrl, { signal: controller.signal });
  } catch {
    throw new Error(
      `ZYFAI_ENV=local targets ${executionApiUrl} but nothing is reachable. ` +
        "Start zyfai-api from workspace root: pnpm dev:zyfai-api (or pnpm dev:mcp). " +
        "Or use staging: ZYFAI_ENV=staging pnpm run test:integration",
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function startIntegrationMcpServer(): Promise<IntegrationMcpServer> {
  const external = process.env.MCP_INTEGRATION_BASE_URL?.trim();
  if (external) {
    return {
      baseUrl: external.replace(/\/$/, ""),
      close: async () => {},
    };
  }

  applyIntegrationServerEnv();
  const { createApp } = await import("../create-app.js");
  const { app } = createApp();

  const httpServer = await new Promise<Server>((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
    server.on("error", reject);
  });

  const address = httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind integration MCP server");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export async function connectIntegrationMcpClient(
  baseUrl: string,
  accessToken?: string,
): Promise<Client> {
  const client = new Client(
    { name: "zyfai-mcp-integration", version: "0.0.0" },
    { capabilities: {} },
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(`${baseUrl.replace(/\/$/, "")}/mcp`),
    accessToken
      ? {
          requestInit: {
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        }
      : undefined,
  );
  await client.connect(transport);
  return client;
}

export function parseMcpToolJson<T = unknown>(
  result: Awaited<ReturnType<Client["callTool"]>>,
): T {
  if (result.isError) {
    const content = result.content as Array<{ type: string; text?: string }>;
    const message =
      content?.[0]?.type === "text" && content[0].text
        ? content[0].text
        : "MCP tool returned isError";
    throw new Error(message);
  }
  const content = result.content as Array<{ type: string; text?: string }>;
  const block = content?.[0];
  if (!block || block.type !== "text" || !block.text) {
    throw new Error("Expected text content from MCP tool");
  }
  return parseToolText<T>(block.text);
}

function parseToolText<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    const objectAt = text.indexOf("{");
    const arrayAt = text.indexOf("[");
    const cut =
      objectAt === -1
        ? arrayAt
        : arrayAt === -1
          ? objectAt
          : Math.min(objectAt, arrayAt);
    if (cut === -1) {
      throw new Error("Expected JSON content from MCP tool");
    }
    return JSON.parse(text.slice(cut)) as T;
  }
}

export function logIntegrationEvidence(
  suiteId: string,
  payload: Record<string, unknown>,
): void {
  console.log(
    JSON.stringify({
      evidence: suiteId,
      environment: integrationEnvironment(),
      mcpBaseUrl:
        process.env.MCP_INTEGRATION_BASE_URL?.trim() ?? "in-process",
      ...payload,
      links: {
        executionApi: integrationApiUrls().executionApiUrl,
        dataApi: integrationApiUrls().dataApiUrl,
      },
    }),
  );
}

const SERVER_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

/**
 * In-process write tools need the same OAuth secrets as the local API.
 * Values stay in the process. They are not logged.
 */
export function prepareIntegrationWriteServer(): void {
  const envPath = path.join(SERVER_ROOT, ".env");
  let fileEnv: Record<string, string> = {};
  try {
    fileEnv = Object.fromEntries(
      readFileSync(envPath, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#") && line.includes("="))
        .map((line) => {
          const index = line.indexOf("=");
          return [
            line.slice(0, index),
            line.slice(index + 1).replace(/^["']|["']$/g, ""),
          ];
        }),
    );
  } catch {
    fileEnv = {};
  }
  for (const key of [
    "MCP_OAUTH_JWT_SECRET",
    "MCP_SERVER_EXCHANGE_SECRET",
    "MCP_RESOURCE_URL",
    "MCP_OAUTH_ISSUER",
  ]) {
    if (!process.env[key]?.trim() && fileEnv[key]) {
      process.env[key] = fileEnv[key];
    }
  }
  process.env.MCP_WRITE_TOOLS_ENABLED = "true";
}

export type IntegrationManualPoolTarget = {
  chainId: 8453;
  protocolId: string;
  pool: string;
  weightBps: 10_000;
};

export async function integrationManualUsdcTargets(
  sdk: ZyfaiSDK,
): Promise<[IntegrationManualPoolTarget, IntegrationManualPoolTarget]> {
  const [protocols, opportunities] = await Promise.all([
    sdk.getAvailableProtocols(8453),
    sdk.getConservativeOpportunities(8453, "USDC"),
  ]);
  const protocolIdByName = new Map(
    protocols.protocols.map((protocol) => [
      protocol.name.toLowerCase(),
      protocol.id,
    ]),
  );
  const ranked = [...opportunities.data].sort(
    (left, right) => (right.tvl ?? 0) - (left.tvl ?? 0),
  );
  const targets: IntegrationManualPoolTarget[] = [];
  const seen = new Set<string>();
  for (const opportunity of ranked) {
    if (!opportunity.protocolName || !opportunity.poolName) continue;
    // Same rule as the MCP tools: only explicitly live opportunities count.
    if (!isAvailableOpportunity(opportunity)) continue;
    const protocolId = protocolIdByName.get(
      opportunity.protocolName.toLowerCase(),
    );
    if (!protocolId) continue;
    const key = `${protocolId}:${opportunity.poolName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      chainId: 8453,
      protocolId,
      pool: opportunity.poolName,
      weightBps: 10_000,
    });
    if (targets.length === 2) return [targets[0]!, targets[1]!];
  }
  throw new Error(
    `Need two live conservative USDC pools on Base; matched ${targets.length}`,
  );
}

function slotAmount(slot: {
  underlyingAmount?: string;
  amount?: string;
  decimals?: number;
}): bigint {
  const raw = slot.underlyingAmount ?? slot.amount ?? "0";
  try {
    if (raw.startsWith("0x") || raw.startsWith("0X")) return BigInt(raw);
    if (raw.includes(".")) {
      const [whole, fraction = ""] = raw.split(".");
      const decimals = slot.decimals ?? 6;
      const padded = `${fraction}${"0".repeat(decimals)}`.slice(0, decimals);
      return BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(padded || "0");
    }
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

export async function waitForSdkPool(
  sdk: ZyfaiSDK,
  userAddress: string,
  pool: string,
): Promise<{ elapsedMs: number }> {
  const started = Date.now();
  const timeoutMs = 300_000;
  while (Date.now() - started < timeoutMs) {
    const response = await sdk.getPositions(userAddress, 8453);
    const held = (response.portfolio?.positions ?? []).filter((slot) => {
      const chain = slot.chain?.toLowerCase();
      if (chain && chain !== "8453" && chain !== "base") return false;
      if (slot.token_symbol && slot.token_symbol.toUpperCase() !== "USDC") {
        return false;
      }
      return slotAmount(slot) > 0n;
    });
    if (held.length > 0 && held.every((slot) => slot.pool === pool)) {
      return { elapsedMs: Date.now() - started };
    }
    await new Promise((resolve) => setTimeout(resolve, 8_000));
  }
  throw new Error(`Timed out waiting for USDC allocated to ${pool}`);
}

async function executionJson<T>(
  pathName: string,
  init: RequestInit,
): Promise<T> {
  const { executionApiUrl } = integrationApiUrls();
  const apiKey = readIntegrationApiKey();
  const response = await fetch(`${executionApiUrl}/api/v1${pathName}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { "X-API-Key": apiKey } : {}),
      Origin: executionApiUrl,
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `${pathName} failed (${response.status}): ${text.slice(0, 180)}`,
    );
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/**
 * SIWE as the throwaway user, then complete MCP OAuth for configure scope.
 * Returns the MCP access token. Does not print the token.
 */
export async function authorizeIntegrationMcpSession(
  privateKey: Hex,
): Promise<string> {
  const { executionApiUrl } = integrationApiUrls();
  const account = privateKeyToAccount(privateKey);
  const challenge = await executionJson<{ nonce: string }>("/auth/challenge", {
    method: "POST",
    body: "{}",
  });
  const prepared = await executionJson<{
    message: Record<string, unknown>;
    preparedMessage: string;
  }>("/auth/siwe/prepare", {
    method: "POST",
    body: JSON.stringify({
      nonce: challenge.nonce,
      address: account.address,
      chainId: 8453,
    }),
  });
  const signature = await account.signMessage({
    message: prepared.preparedMessage,
  });
  const login = await executionJson<{ accessToken: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ message: prepared.message, signature }),
  });
  if (!login.accessToken) {
    throw new Error("SIWE login did not return an access token");
  }

  const redirectUri = "http://127.0.0.1/callback";
  const registered = await executionJson<{ client_id: string }>(
    "/oauth/register",
    {
      method: "POST",
      body: JSON.stringify({
        client_name: "zyfai-mcp-integration",
        redirect_uris: [redirectUri],
      }),
    },
  );
  const verifier = randomBytes(32).toString("base64url");
  const challengeCode = createHash("sha256")
    .update(verifier)
    .digest("base64url");
  const state = randomBytes(16).toString("hex");
  const resource = (
    process.env.MCP_RESOURCE_URL?.trim() || "https://mcp.zyf.ai"
  ).replace(/\/$/, "");
  const authorizeUrl = new URL(`${executionApiUrl}/api/v1/oauth/authorize`);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", registered.client_id);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("code_challenge", challengeCode);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  authorizeUrl.searchParams.set(
    "scope",
    "mcp:tools:read mcp:tools:write:configure",
  );
  authorizeUrl.searchParams.set("resource", resource);
  authorizeUrl.searchParams.set("state", state);
  const authorize = await fetch(authorizeUrl, { redirect: "manual" });
  if (authorize.status !== 302 && authorize.status !== 303) {
    throw new Error(
      `oauth authorize failed (${authorize.status}): ${(await authorize.text()).slice(0, 180)}`,
    );
  }
  const setCookies = authorize.headers.getSetCookie?.() ?? [];
  const consent = setCookies
    .map((cookie) => cookie.split(";")[0] ?? "")
    .find((cookie) => cookie.startsWith("mcp_oauth_consent="));
  if (!consent) {
    throw new Error("OAuth authorize did not set a consent cookie");
  }
  const consentComplete = await executionJson<{ redirectUrl: string }>(
    "/oauth/consent/complete",
    {
      method: "POST",
      headers: { Cookie: consent },
      body: JSON.stringify({
        state,
        zyfaiAccessToken: login.accessToken,
      }),
    },
  );
  const code = new URL(consentComplete.redirectUrl).searchParams.get("code");
  if (!code) {
    throw new Error("OAuth consent did not return an authorization code");
  }
  const token = await executionJson<{ access_token: string }>("/oauth/token", {
    method: "POST",
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: registered.client_id,
      code_verifier: verifier,
      resource,
    }),
  });
  if (!token.access_token) {
    throw new Error("OAuth token response missing access_token");
  }
  return token.access_token;
}

const ERC20_TRANSFER_ABI = [
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

/** 0.1 USDC. Same cap as the SDK fresh-user smokes. */
export const INTEGRATION_SMOKE_USDC = 100_000n;

export type IntegrationFreshUser = {
  privateKey: Hex;
  address: `0x${string}`;
  apiKey: string;
};

/**
 * Throwaway EOA funded with 0.1 USDC from PRIVATE_KEY.
 * The key is not persisted. Funds left on this address are lost when the process exits.
 */
export async function fundIntegrationFreshUser(
  clientName: string,
): Promise<IntegrationFreshUser> {
  const privateKey = generatePrivateKey();
  const address = privateKeyToAccount(privateKey).address;
  console.warn(
    `[integration] Ephemeral test user ${address}: funds sent here are permanently lost.`,
  );
  const { executionApiUrl } = integrationApiUrls();
  const adminKey =
    process.env[`${integrationEnvPrefix()}_SDK_API_KEYS_ADMIN_API_KEY`]?.trim();
  if (!adminKey) {
    throw new Error("missing SDK API keys admin key");
  }
  const keyResponse = await fetch(`${executionApiUrl}/api/v1/admin/sdk-api-keys`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": adminKey,
    },
    body: JSON.stringify({ clientName, walletAddress: address }),
  });
  if (!keyResponse.ok) {
    throw new Error(
      `Failed to create integration SDK API key: ${keyResponse.status} ${(await keyResponse.text()).slice(0, 180)}`,
    );
  }
  const created = (await keyResponse.json()) as { data?: { apiKey?: string } };
  if (!created.data?.apiKey) {
    throw new Error("Integration SDK API key response did not include an API key");
  }

  const masterKey = process.env.PRIVATE_KEY?.trim() as Hex;
  const master = privateKeyToAccount(masterKey);
  const token = getDefaultTokenAddress(8453) as `0x${string}`;
  const walletClient = createWalletClient({
    account: master,
    chain: base,
    transport: http(),
  });
  const publicClient = createPublicClient({ chain: base, transport: http() });
  const fundingNonce = await publicClient.getTransactionCount({
    address: master.address,
    blockTag: "pending",
  });
  let hash: Hex;
  try {
    hash = await walletClient.writeContract({
      address: token,
      abi: ERC20_TRANSFER_ABI,
      functionName: "transfer",
      args: [address, INTEGRATION_SMOKE_USDC],
      nonce: fundingNonce,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const nextNonce = message.match(/next nonce (\d+)/);
    if (!nextNonce) throw error;
    hash = await walletClient.writeContract({
      address: token,
      abi: ERC20_TRANSFER_ABI,
      functionName: "transfer",
      args: [address, INTEGRATION_SMOKE_USDC],
      nonce: Number(nextNonce[1]),
    });
  }
  const receipt = await publicClient.waitForTransactionReceipt({
    hash,
    confirmations: 2,
  });
  if (receipt.status !== "success") {
    throw new Error("Fresh user USDC funding transaction failed");
  }
  return { privateKey, address, apiKey: created.data.apiKey };
}

export function integrationUserSdkConfig(apiKey: string) {
  const { executionApiUrl } = integrationApiUrls();
  const dataApiUrl =
    process.env.ZYFAI_DATA_API_URL?.trim() ||
    (integrationEnvironment() === "local"
      ? "https://staging-defiapi.zyf.ai"
      : integrationApiUrls().dataApiUrl);
  return {
    apiKey,
    executionApiUrl,
    dataApiUrl,
    bypassMinPortfolio: true,
  };
}
