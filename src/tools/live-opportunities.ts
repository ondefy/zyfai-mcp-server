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

/** Keep only rows explicitly marked live and available (unlocked, non-zero liquidity). */
export function onlyLiveOpportunities<T>(data: T): T {
  if (Array.isArray(data)) {
    return data.filter(isAvailableOpportunity) as unknown as T;
  }
  if (!data || typeof data !== "object") return data;

  const record = data as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };
  if (Array.isArray(record.data)) {
    next.data = record.data.filter(isAvailableOpportunity);
  }
  if (Array.isArray(record.opportunities)) {
    next.opportunities = record.opportunities.filter(isAvailableOpportunity);
  }
  return next as T;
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
