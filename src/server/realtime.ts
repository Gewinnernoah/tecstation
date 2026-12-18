import type { ServerWebSocket } from "bun";

export type ClientData = Record<string, never>;

const clients = new Set<ServerWebSocket<ClientData>>();

export const hub = {
  add(ws: ServerWebSocket<ClientData>) {
    clients.add(ws);
  },
  remove(ws: ServerWebSocket<ClientData>) {
    clients.delete(ws);
  },
  broadcast(event: string, payload: any = {}) {
    const message = JSON.stringify({ type: event, payload, at: Date.now() });
    for (const ws of clients) {
      try {
        ws.send(message);
      } catch {
        clients.delete(ws);
      }
    }
  },
  count() {
    return clients.size;
  },
};

/** Broadcast a data-changed event; clients refresh the matching resource. */
export function changed(resource: string, extra: any = {}) {
  hub.broadcast("data:changed", { resource, ...extra });
}
