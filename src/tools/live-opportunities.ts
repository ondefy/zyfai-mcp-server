export interface PartnerReservedPool {
  protocol: string;
  pool: string;
}

/**
 * Baseline partner-exclusive pools from zyfai-api partner-executor.constants.ts.
 * Excluded from public/unauthenticated and non-partner opportunity reads so
 * ineligible users are never shown pools they cannot be allocated to on-chain.
 */
export const DEFAULT_PARTNER_RESERVED_POOLS: readonly PartnerReservedPool[] = [
  { protocol: "Ipor", pool: "USDC Lending Optimizer Tezos" },
  { protocol: "Ipor", pool: "Nvidia Carry Trade Tezos" },
  { protocol: "Ipor", pool: "Google Carry Trade Tezos" },
  { protocol: "Ipor", pool: "Meta Carry Trade Tezos" },
];

function normalizedKey(protocol: string, pool: string): string {
  return `${protocol.trim().toLowerCase()}:${pool.trim().toLowerCase()}`;
}

function poolKeysOf(pools: readonly PartnerReservedPool[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const entry of pools) {
    if (entry?.protocol && entry?.pool) {
      keys.add(normalizedKey(entry.protocol, entry.pool));
    }
  }
  return keys;
}

export function buildPartnerReservedPoolKeys(
  pools: readonly PartnerReservedPool[] = DEFAULT_PARTNER_RESERVED_POOLS,
): ReadonlySet<string> {
  const keys = new Set<string>(poolKeysOf(DEFAULT_PARTNER_RESERVED_POOLS));
  for (const key of poolKeysOf(pools)) {
    keys.add(key);
  }
  return keys;
}

const DEFAULT_PARTNER_RESERVED_POOL_KEYS = buildPartnerReservedPoolKeys();

function rowPoolKey(row: unknown): string | null {
  if (!row || typeof row !== "object") return null;
  const candidate = row as {
    protocolName?: unknown;
    protocol_name?: unknown;
    protocol?: unknown;
    poolName?: unknown;
    pool_name?: unknown;
    pool?: unknown;
  };
  const protocol =
    candidate.protocolName ?? candidate.protocol_name ?? candidate.protocol;
  const pool = candidate.poolName ?? candidate.pool_name ?? candidate.pool;
  if (typeof protocol !== "string" || typeof pool !== "string") return null;
  return normalizedKey(protocol, pool);
}

export function isPartnerReservedPool(
  row: unknown,
  reservedKeys: ReadonlySet<string> = DEFAULT_PARTNER_RESERVED_POOL_KEYS,
): boolean {
  const key = rowPoolKey(row);
  return key !== null && reservedKeys.has(key);
}

export function isAvailableOpportunity(row: unknown): boolean {
  if (!row || typeof row !== "object") return false;
  const candidate = row as {
    status?: unknown;
    locked?: unknown;
    liquidity?: unknown;
    liquidityUsd?: unknown;
  };
  if (typeof candidate.status !== "string") return false;
  if (candidate.status.trim().toLowerCase() !== "live") return false;
  if (candidate.locked === true) return false;
  if (candidate.liquidity === 0 || candidate.liquidityUsd === 0) return false;
  return true;
}

function filterOpportunityPayload<T>(
  data: T,
  predicate: (row: unknown) => boolean,
): T {
  if (Array.isArray(data)) {
    return data.filter(predicate) as unknown as T;
  }
  if (!data || typeof data !== "object") return data;

  const record = data as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };
  if (Array.isArray(record.data)) {
    next.data = record.data.filter(predicate);
  }
  if (Array.isArray(record.opportunities)) {
    next.opportunities = record.opportunities.filter(predicate);
  }
  return next as T;
}

/** Keep only rows explicitly marked live and available (unlocked, non-zero liquidity). */
export function onlyLiveOpportunities<T>(data: T): T {
  return filterOpportunityPayload(data, isAvailableOpportunity);
}

/**
 * Keep only live, available opportunities that are eligible for public /
 * non-partner users (excludes partner-exclusive pools).
 */
export function onlyPublicLiveOpportunities<T>(
  data: T,
  reservedPools?: readonly PartnerReservedPool[],
): T {
  const reservedKeys = reservedPools
    ? buildPartnerReservedPoolKeys(reservedPools)
    : DEFAULT_PARTNER_RESERVED_POOL_KEYS;
  return filterOpportunityPayload(
    data,
    (row) => isAvailableOpportunity(row) && !isPartnerReservedPool(row, reservedKeys),
  );
}

/**
 * Keep only live, available opportunities explicitly whitelisted for an
 * authenticated partner wallet (mirrors zyfai-api isPoolAllowedForUser).
 */
export function onlyPartnerAllowedLiveOpportunities<T>(
  data: T,
  allowedPools: readonly PartnerReservedPool[],
): T {
  const allowedKeys = poolKeysOf(allowedPools);
  return filterOpportunityPayload(data, (row) => {
    if (!isAvailableOpportunity(row)) return false;
    const key = rowPoolKey(row);
    return key !== null && allowedKeys.has(key);
  });
}

export function isAvailableCarryRoute(route: unknown): boolean {
  if (!route || typeof route !== "object") return false;
  const candidate = route as {
    status?: unknown;
    locked?: unknown;
    borrow?: { executable?: unknown; liquidityUsd?: unknown } | null;
    lend?: { liquidityUsd?: unknown } | null;
  };
  if (
    candidate.status !== undefined &&
    (typeof candidate.status !== "string" ||
      candidate.status.trim().toLowerCase() !== "live")
  ) {
    return false;
  }
  if (candidate.locked === true) return false;
  if (candidate.borrow && typeof candidate.borrow === "object") {
    if (candidate.borrow.executable === false) return false;
    if (candidate.borrow.liquidityUsd === 0) return false;
  }
  if (candidate.lend && typeof candidate.lend === "object") {
    if (candidate.lend.liquidityUsd === 0) return false;
  }
  return true;
}

/** Keep only executable, available carry routes. */
export function onlyAvailableCarryRoutes<T>(routes: T[]): T[] {
  return routes.filter(isAvailableCarryRoute);
}
