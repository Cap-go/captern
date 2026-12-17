import { DurableObject } from "cloudflare:workers";
import { StreamHub } from "./stream";
import type { NormalizedPush } from "./types";

// A stream and the monitor sending its alerts can land in different isolates,
// regions or API domains. Rendezvous on the device key, independent of host.
export class DeviceStream extends DurableObject {
  private readonly hub = new StreamHub();

  fetch(request: Request) {
    return this.hub.createSseResponse(new URL(request.url).searchParams.get("key")!, request.signal);
  }

  async publish(key: string, push: NormalizedPush) {
    return this.hub.publish(key, push);
  }
}

export function deviceStreams(namespace: DurableObjectNamespace<DeviceStream>) {
  const device = (key: string) => namespace.get(namespace.idFromName(key));
  return {
    createSseResponse(key: string) {
      return device(key).fetch("https://stream.internal/?" + new URLSearchParams({ key }));
    },
    async publish(key: string, push: NormalizedPush) {
      try {
        return await device(key).publish(key, push);
      } catch {
        // A failed stream must not block APNs or FCM.
        console.error("Stream fan-out failed");
        return 0;
      }
    },
  };
}
