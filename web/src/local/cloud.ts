// Used by the loopback preview server only. This is a byte transport, not a TLS
// endpoint. Certificate validation and device identity stay inside the firmware.
import { connect, type Socket } from "node:net";
import type { ServerWebSocket } from "bun";
import { connect as tlsConnect } from "node:tls";
import { networkInterfaces } from "node:os";
import { services, serviceForPort, type Service } from "../hostNetwork";

// Check the actual OS-selected route and certificate, with no HTTP request,
// simulated identity, credentials or firmware traffic.
export function checkRoute(service: Service): Promise<{ ip: string; device: string }> {
  const host = services[service].host;
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({ host, servername: host, port: 443, family: 4 }, () => {
      const ip = socket.localAddress;
      if (socket.authorized && ip) {
        const device = Object.entries(networkInterfaces()).find(([, addresses]) =>
          addresses?.some(a => a.address === ip))?.[0] ?? "";
        resolve({ ip, device });
      }
      socket.destroy();
    });
    const deadline = setTimeout(() => socket.destroy(), 6000);
    socket.once("error", () => socket.destroy());
    socket.once("close", () => {
      clearTimeout(deadline);
      reject(Error("network unavailable"));
    });
  });
}

const MAX_STREAMS = 2;
const MAX_BYTES = 1024 * 1024;

export function allowedUpgrade(host: string | null, origin: string | null, port: number): boolean {
  return host === "127.0.0.1:" + port && origin === "http://" + host;
}

function readService(text: string): Service | null {
  try {
    const hello = JSON.parse(text);
    const routes = hello?.routes;
    return hello?.hello === "passportsim-relay" && Array.isArray(routes) && routes.length === 1
      && routes[0]?.port === 443 ? serviceForPort(routes[0]?.host_port) : null;
  } catch {
    return null;
  }
}

export function acceptsHello(text: string) {
  return readService(text) !== null;
}

export function parseConnect(bytes: Buffer): boolean {
  return bytes.length === 20 && bytes[0] === 1 && bytes.readUInt16LE(1) === 443
    && bytes.subarray(3).equals(Buffer.from("host.emu.internal"));
}

export function packet(kind: number, stream: number, bytes: Buffer) {
  const out = Buffer.alloc(5 + bytes.length);
  out[0] = kind;
  out.writeUInt32LE(stream, 1);
  bytes.copy(out, 5);
  return out;
}

export interface CloudSession {
  service: Service | null;
  streams: Map<number, Socket>;
  attempts: number;
}

type Peer = ServerWebSocket<CloudSession>;
const credit = Buffer.from([64, 0, 0, 0]);

function send(ws: Peer, kind: number, id: number, body: Buffer) {
  if (ws.readyState === 1 && ws.sendBinary(packet(kind, id, body)) === 0) {
    ws.close(1011, "relay full");
  }
}

function open(ws: Peer, id: number) {
  const state = ws.data;
  if (!state.service) return;
  const socket = connect({ host: services[state.service].host, port: 443, family: 4 });
  state.streams.set(id, socket);
  socket.setTimeout(15000, () => socket.destroy());
  socket.on("connect", () => send(ws, 3, id, credit));
  socket.on("data", (bytes) => {
    if (socket.bytesRead > MAX_BYTES) {
      socket.destroy();
      return;
    }
    for (let offset = 0; offset < bytes.length; offset += 4096) {
      send(ws, 2, id, bytes.subarray(offset, offset + 4096));
    }
  });
  socket.on("error", () => socket.destroy());
  socket.on("close", () => {
    if (state.streams.get(id) === socket) {
      state.streams.delete(id);
      send(ws, 4, id, Buffer.from([3]));
    }
  });
}

export const cloudSocket = {
  maxPayloadLength: 8192,
  backpressureLimit: MAX_BYTES,
  closeOnBackpressureLimit: true,
  idleTimeout: 90,
  message(ws: Peer, data: string | Buffer) {
    const state = ws.data;
    if (!state.service) {
      state.service = typeof data === "string" ? readService(data) : null;
      if (!state.service) return ws.close(1008, "route refused");
      const route = { port: 443, host_port: services[state.service].hostPort };
      ws.sendText(JSON.stringify({ ready: true, routes: [route], buffer: 64 }));
      send(ws, 3, 0, credit);
      return;
    }
    if (typeof data === "string" || data.length < 5) return ws.close(1008, "invalid packet");
    const id = data.readUInt32LE(1);
    const body = data.subarray(5);
    const socket = state.streams.get(id);
    if (id === 0) return ws.close(1008, "invalid stream");
    switch (data[0]) {
      case 1:
        if (socket || !parseConnect(body) || state.streams.size >= MAX_STREAMS || ++state.attempts > 64) {
          return ws.close(1008, "connection refused");
        }
        open(ws, id);
        break;
      case 2:
        if (!socket || socket.destroyed) return;
        if (socket.bytesWritten + body.length > MAX_BYTES || socket.writableLength > 65536) {
          socket.destroy();
          return;
        }
        socket.write(body, () => send(ws, 3, id, credit));
        break;
      case 4:
        state.streams.delete(id);
        socket?.destroy();
        break;
      default:
        ws.close(1008, "invalid command");
    }
  },
  close(ws: Peer) {
    for (const socket of ws.data.streams.values()) socket.destroy();
    ws.data.streams.clear();
  },
};
