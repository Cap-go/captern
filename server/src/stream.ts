import type { NormalizedPush } from "./types";

const encoder = new TextEncoder();

interface StreamSubscriber {
  enqueue: (chunk: Uint8Array) => void;
  close: () => void;
}

/**
 * In-memory SSE hub for GET /stream/:device_key.
 * Allows de-Googled Android / self-hosted clients to maintain a live alert stream without FCM.
 */
export class StreamHub {
  private subscribers = new Map<string, Set<StreamSubscriber>>();

  subscriberCount(deviceKey?: string): number {
    if (deviceKey) {
      return this.subscribers.get(deviceKey)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.subscribers.values()) {
      total += set.size;
    }
    return total;
  }

  publish(deviceKey: string, push: NormalizedPush): number {
    const set = this.subscribers.get(deviceKey);
    if (!set || set.size === 0) return 0;

    const payload = encoder.encode(`id: ${push.id}\nevent: push\ndata: ${JSON.stringify(push)}\n\n`);
    let delivered = 0;
    for (const sub of Array.from(set)) {
      try {
        sub.enqueue(payload);
        delivered++;
      } catch {
        set.delete(sub);
      }
    }
    if (set.size === 0) {
      this.subscribers.delete(deviceKey);
    }
    return delivered;
  }

  createSseResponse(deviceKey: string, signal?: AbortSignal): Response {
    let activeSub: StreamSubscriber | null = null;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
      if (activeSub) {
        const set = this.subscribers.get(deviceKey);
        if (set) {
          set.delete(activeSub);
          if (set.size === 0) this.subscribers.delete(deviceKey);
        }
        activeSub = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const sub: StreamSubscriber = {
          enqueue: (chunk) => controller.enqueue(chunk),
          close: () => {
            try {
              controller.close();
            } catch {
              // ignore already closed stream
            }
          },
        };
        activeSub = sub;
        let set = this.subscribers.get(deviceKey);
        if (!set) {
          set = new Set();
          this.subscribers.set(deviceKey, set);
        }
        set.add(sub);

        controller.enqueue(
          encoder.encode(
            `event: connected\ndata: ${JSON.stringify({ device_key: deviceKey, timestamp: Date.now() })}\n\n`,
          ),
        );

        keepaliveTimer = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`));
          } catch {
            cleanup();
          }
        }, 25_000);

        if (signal) {
          signal.addEventListener("abort", () => {
            cleanup();
            sub.close();
          });
        }
      },
      cancel: () => {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  }
}
