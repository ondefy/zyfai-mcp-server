export type BipProgressPhase =
  | "thinking"
  | "reading"
  | "delegating"
  | "specialists"
  | "synthesizing"
  | "preparing_deposit";

export type BipProgressEvent = {
  type: "progress";
  step: number;
  total?: number;
  label: string;
  phase: BipProgressPhase;
  activeSpecialists?: string[];
  completedSpecialists?: string[];
};

export type BipProgressCallback = (event: BipProgressEvent) => void;

export type BipStreamOptions = {
  onProgress?: BipProgressCallback;
  signal?: AbortSignal;
};

function parseSseBlock(block: string): { event: string; data: string } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      event = rawLine.slice(6).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

export async function consumeBipSseStream<T>(
  body: ReadableStream<Uint8Array>,
  onProgress?: BipProgressCallback,
): Promise<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: T | undefined;
  let hasResult = false;

  const processBuffer = (flushAll: boolean) => {
    const normalized = buffer.replace(/\r\n/g, "\n");
    const parts = normalized.split("\n\n");
    buffer = flushAll ? "" : (parts.pop() ?? "");

    for (const part of parts) {
      const parsed = parseSseBlock(part);
      if (!parsed) continue;
      if (parsed.event === "progress") {
        try {
          const payload = JSON.parse(parsed.data) as BipProgressEvent;
          if (payload?.label) onProgress?.(payload);
        } catch {
          // Ignore malformed progress events.
        }
      } else if (parsed.event === "result") {
        result = JSON.parse(parsed.data) as T;
        hasResult = true;
      } else if (parsed.event === "error") {
        let statusCode = 500;
        let message = "Bip request failed";
        try {
          const payload = JSON.parse(parsed.data) as {
            statusCode?: number;
            message?: string;
          };
          if (typeof payload?.statusCode === "number") statusCode = payload.statusCode;
          if (typeof payload?.message === "string" && payload.message) {
            message = payload.message;
          }
        } catch {
          // Keep generic error.
        }
        if (statusCode === 429) throw new Error("Rate limit exceeded");
        if (statusCode === 401) throw new Error("Unauthorized");
        if (statusCode === 403) throw new Error("Forbidden");
        throw new Error(message);
      }
    }
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      processBuffer(false);
    }
    buffer += decoder.decode();
    processBuffer(true);
  } finally {
    reader.releaseLock();
  }

  if (!hasResult) {
    throw new Error("Bip stream ended without a result");
  }
  return result as T;
}

export async function streamBipEndpoint<T>(params: {
  baseUrl: string;
  path: string;
  accessToken: string;
  body: unknown;
  signal?: AbortSignal;
  onProgress?: BipProgressCallback;
}): Promise<{ supported: true; result: T } | { supported: false }> {
  const url = `${params.baseUrl.replace(/\/$/, "")}${params.path}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${params.accessToken}`,
    },
    body: JSON.stringify(params.body),
    signal: params.signal,
  });

  if (
    response.status === 404 ||
    response.status === 405 ||
    response.status === 501
  ) {
    return { supported: false };
  }
  if (response.status === 429) throw new Error("Rate limit exceeded");
  if (response.status === 401) throw new Error("Unauthorized");
  if (response.status === 403) throw new Error("Forbidden");
  if (!response.ok) {
    throw new Error(`Bip stream failed with status ${response.status}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    return { supported: false };
  }

  const result = await consumeBipSseStream<T>(response.body, params.onProgress);
  return { supported: true, result };
}
