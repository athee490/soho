type ClosableSocket = { readyState: number; close(code?: number, reason?: string): void };
const OPEN = 1;
const connectionsByCredential = new Map<string, Set<ClosableSocket>>();
const credentialBySocket = new WeakMap<ClosableSocket, string>();
const userBySocket = new WeakMap<ClosableSocket, string>();
const socketsByUser = new Map<string, Set<ClosableSocket>>();

export function trackRealtimeConnection(credentialKey: string, userId: string, socket: ClosableSocket): void {
  const credentialSockets = connectionsByCredential.get(credentialKey) ?? new Set<ClosableSocket>();
  credentialSockets.add(socket);
  connectionsByCredential.set(credentialKey, credentialSockets);
  const userSockets = socketsByUser.get(userId) ?? new Set<ClosableSocket>();
  userSockets.add(socket);
  socketsByUser.set(userId, userSockets);
  credentialBySocket.set(socket, credentialKey);
  userBySocket.set(socket, userId);
  const remove = () => {
    const key = credentialBySocket.get(socket);
    const owner = userBySocket.get(socket);
    if (key) {
      const values = connectionsByCredential.get(key);
      values?.delete(socket);
      if (values?.size === 0) connectionsByCredential.delete(key);
    }
    if (owner) {
      const values = socketsByUser.get(owner);
      values?.delete(socket);
      if (values?.size === 0) socketsByUser.delete(owner);
    }
  };
  (socket as ClosableSocket & { once?: (event: string, listener: () => void) => void }).once?.("close", remove);
  (socket as ClosableSocket & { once?: (event: string, listener: () => void) => void }).once?.("error", remove);
}

export function closeRealtimeConnectionsForSession(sessionId: string): void {
  closeCredentialConnections(sessionId);
}

export function closeRealtimeConnectionsForApiToken(tokenId: string): void {
  closeCredentialConnections(`api-token:${tokenId}`);
}

export function closeRealtimeConnectionsForUser(userId: string): void {
  for (const socket of socketsByUser.get(userId) ?? []) closeSocket(socket);
}

export function closeAllRealtimeConnections(): void {
  for (const sockets of connectionsByCredential.values()) for (const socket of sockets) closeSocket(socket);
}

function closeCredentialConnections(key: string): void {
  for (const socket of connectionsByCredential.get(key) ?? []) closeSocket(socket);
}

function closeSocket(socket: ClosableSocket): void {
  if (socket.readyState === OPEN || socket.readyState === 0) socket.close(4401, "Credential revoked");
}
