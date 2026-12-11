export const DEFAULT_RISK_ROW_LIMIT = 40;

export function capRows<T>(
  rows: T[],
  limit = DEFAULT_RISK_ROW_LIMIT,
): { rows: T[]; total: number; truncated: boolean } {
  const bounded = Math.max(0, limit);
  return {
    rows: rows.slice(0, bounded),
    total: rows.length,
    truncated: rows.length > bounded,
  };
}

const CHAIN_IDS: Record<string, number> = {
  ethereum: 1,
  mainnet: 1,
  eth: 1,
  base: 8453,
  arbitrum: 42161,
  arb: 42161,
};

export interface PositionRiskInput {
  chain?: unknown;
  chainId?: unknown;
  chain_id?: unknown;
  protocol_name?: unknown;
  protocolName?: unknown;
  protocol?: unknown;
  pool?: unknown;
  pool_name?: unknown;
  poolName?: unknown;
  [key: string]: unknown;
}

export interface PoolRiskMatch {
  chain_id?: number;
  protocol?: string;
  pool?: string;
  [key: string]: unknown;
}

export interface PoolStatusMatch {
  chainId?: number;
  protocolName?: string;
  poolName?: string;
  assessment?: unknown;
  healthScore?: string;
  riskLevel?: string;
  [key: string]: unknown;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function chainIdOf(position: PositionRiskInput): number | undefined {
  const raw = position.chainId ?? position.chain_id ?? position.chain;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) return Number(raw);
  if (typeof raw === "string") return CHAIN_IDS[raw.trim().toLowerCase()];
  return undefined;
}

function protocolOf(position: PositionRiskInput): string {
  return text(position.protocol_name ?? position.protocolName ?? position.protocol);
}

function poolOf(position: PositionRiskInput): string {
  return text(position.pool ?? position.pool_name ?? position.poolName);
}

function riskKey(chainId: number, protocol: string, pool: string): string {
  return `${chainId}|${protocol}|${pool}`;
}

export function positionSlots(response: unknown): PositionRiskInput[] {
  if (!response || typeof response !== "object") return [];
  const portfolio = (response as { portfolio?: unknown }).portfolio ?? response;
  if (Array.isArray(portfolio)) return portfolio as PositionRiskInput[];
  if (portfolio && typeof portfolio === "object") {
    const positions = (portfolio as { positions?: unknown }).positions;
    if (Array.isArray(positions)) return positions as PositionRiskInput[];
  }
  return [];
}

export function attachPositionRisk(
  positions: PositionRiskInput[],
  poolRiskRows: PoolRiskMatch[],
  poolStatusRows: PoolStatusMatch[],
): Array<PositionRiskInput & {
  matched: boolean;
  poolRisk: PoolRiskMatch | null;
  poolStatus: PoolStatusMatch | null;
}> {
  const statusByKey = new Map<string, PoolStatusMatch>();
  for (const row of poolStatusRows) {
    const protocol = text(row.protocolName);
    const pool = text(row.poolName);
    if (typeof row.chainId !== "number" || !protocol || !pool) continue;
    statusByKey.set(riskKey(row.chainId, protocol, pool), row);
  }

  return positions.map((position) => {
    const protocol = protocolOf(position);
    const pool = poolOf(position);
    const chainId = chainIdOf(position);
    const candidates = poolRiskRows.filter(
      (row) => text(row.protocol) === protocol && text(row.pool) === pool,
    );
    const narrowed =
      chainId === undefined
        ? candidates
        : candidates.filter((row) => row.chain_id === chainId);
    const poolRisk = narrowed.length === 1 ? narrowed[0] : null;
    const resolvedChain = poolRisk?.chain_id ?? chainId;
    const poolStatus =
      resolvedChain === undefined
        ? null
        : statusByKey.get(riskKey(resolvedChain, protocol, pool)) ?? null;
    return {
      ...position,
      matched: poolRisk !== null || poolStatus !== null,
      poolRisk,
      poolStatus,
    };
  });
}
