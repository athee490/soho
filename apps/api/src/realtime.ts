import type { IncomingMessage, Server } from "node:http";
import { WebSocketServer } from "ws";
import { resolveRealtimeCredential } from "./auth.js";
import { closeAllRealtimeConnections, trackRealtimeConnection } from "./realtime-connections.js";

type Identity = NonNullable<Awaited<ReturnType<typeof resolveRealtimeCredential>>>;

export function attachRealtimeGateway(server: Server): void {
  const gateway = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  const allowedOrigins = new Set((process.env.APP_ORIGINS ?? "http://localhost:5173,http://localhost:3000").split(",").map(value => value.trim()).filter(Boolean));

  server.on("upgrade", (request, socket, head) => {
    let pathname = "";
    try { pathname = new URL(request.url ?? "/", "http://localhost").pathname; }
    catch { reject(socket, 400, "Bad Request"); return; }
    if (pathname !== "/api/v1/realtime") { reject(socket, 404, "Not Found"); return; }
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.has(origin)) { reject(socket, 403, "Forbidden"); return; }
    void acceptUpgrade(gateway, request, socket, head);
  });

  server.once("close", () => { closeAllRealtimeConnections(); gateway.close(); });
}

async function acceptUpgrade(gateway: WebSocketServer, request: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer): Promise<void> {
  const credential = credentialFromRequest(request);
  let identity: Identity | undefined;
  if (credential) {
    try { identity = await resolveRealtimeCredential(credential); }
    catch { identity = undefined; }
  }
  if (!identity) { reject(socket, 401, "Unauthorized"); return; }
  if (socket.destroyed) return;
  gateway.handleUpgrade(request, socket, head, webSocket => {
    const key = identity!.sessionId ?? `api-token:${identity!.apiTokenId}`;
    trackRealtimeConnection(key, identity!.userId, webSocket);
    webSocket.send(JSON.stringify({ type: "connected" }));
    webSocket.on("message", message => {
      if (message.toString() === "ping") webSocket.send("pong");
    });
  });
}

function credentialFromRequest(request: IncomingMessage): string | undefined {
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer ")) return authorization.slice(7);
  const cookie = request.headers.cookie?.split(";").map(part => part.trim()).find(part => part.startsWith("soho_access="));
  if (!cookie) return undefined;
  try { return decodeURIComponent(cookie.slice("soho_access=".length)); }
  catch { return undefined; }
}

function reject(socket: import("node:stream").Duplex, code: number, phrase: string): void {
  if (socket.destroyed) return;
  socket.write(`HTTP/1.1 ${code} ${phrase}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
