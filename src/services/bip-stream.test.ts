import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type BipProgressEvent,
  consumeBipSseStream,
  streamBipEndpoint,
} from "./bip-stream.js";

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe("MCP Bip SSE stream helper", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses progress and result events across chunk boundaries", async () => {
    const events: BipProgressEvent[] = [];
    const body = streamFromChunks([
      'event: progress\ndata: {"type":"progress","step":1,"phase":"delegating","label":"Gathering account context for specialists…"}',
      '\n\nevent: progress\ndata: {"type":"progress","step":2,"total":5,"phase":"specialists","label":"Consulting Scout, Flux, Pulse, Anchor, and Jinx…"}\n\n',
      'event: result\ndata: {"completed":5,"unavailable":0,"reviews":[]}\n\n',
    ]);

    const result = await consumeBipSseStream<{ completed: number }>(body, (e) =>
      events.push(e),
    );
    expect(events.map((e) => ({ step: e.step, total: e.total, label: e.label }))).toEqual([
      { step: 1, total: undefined, label: "Gathering account context for specialists…" },
      { step: 2, total: 5, label: "Consulting Scout, Flux, Pulse, Anchor, and Jinx…" },
    ]);
    expect(result.completed).toBe(5);
  });

  it("returns supported: false on 404 so callers fall back to the JSON SDK", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
    );
    const outcome = await streamBipEndpoint({
      baseUrl: "https://api.zyf.ai",
      path: "/api/v1/bip/review-thesis/stream",
      accessToken: "jwt",
      body: { proposal: "Test", horizon: "30 days" },
    });
    expect(outcome).toEqual({ supported: false });
  });

  it("maps 429 and 403 SSE errors to standard Bip tool errors", async () => {
    const rateLimited = streamFromChunks([
      'event: error\ndata: {"statusCode":429,"message":"Too many requests"}\n\n',
    ]);
    await expect(consumeBipSseStream(rateLimited)).rejects.toThrow("Rate limit exceeded");

    const forbidden = streamFromChunks([
      'event: error\ndata: {"statusCode":403,"message":"Denied"}\n\n',
    ]);
    await expect(consumeBipSseStream(forbidden)).rejects.toThrow("Forbidden");
  });
});
