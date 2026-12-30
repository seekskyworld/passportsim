// The loopback preview carries opaque guest traffic. TLS stays in the firmware.
import { connect, type Socket } from "node:net";
import { createSocket, type Socket as UdpSocket } from "node:dgram";
import type { ServerWebSocket } from "bun";
import { uplink } from "../hostNetwork";
import { dnsReply, publicIPv4 } from "./internet";

const MAX_STREAMS = 16;
const MAX_PENDING = 1024 * 1024;
const DATAGRAM = 5;

export function allowedUpgrade(host: string | null, origin: string | null, port: number): boolean {
  return host === "127.0.0.1:" + port && origin === "http://" + host;
}

export function acceptsHello(text: string): boolean {
  try {
    const { hello, routes } = JSON.parse(text);
    return hello === "passportsim-relay" && Array.isArray(routes) && routes.length === 1 &&
      routes[0]?.port === uplink.port && routes[0]?.host_port === uplink.host_port;
  } catch {
    return false;
  }
}

export function parseConnect(bytes: Buffer) {
  if (bytes.length < 10 || bytes.length > 18 || bytes[0] !== 1) return null;
  const port = bytes.readUInt16LE(1);
  const host = bytes.toString("latin1", 3);
  return port && publicIPv4(host) ? { host, port } : null;
}

export function packet(kind: number, stream: number, bytes: Buffer) {
  const out = Buffer.alloc(5 + bytes.length);
  out[0] = kind;
  out.writeUInt32LE(stream, 1);
  bytes.copy(out, 5);
  return out;
}

interface Flow {
  socket: UdpSocket;
  idle: ReturnType<typeof setTimeout>;
  waiting: Buffer[] | null;
}

export class CloudSession {
  ready = false;
  streams = new Map<number, Socket>();
  flows = new Map<string, Flow>();
  resolving = 0;
  private tokens = 48;
  private last = performance.now();

  // Limit creation bursts, not the total lifetime of a healthy session.
  admit() {
    const now = performance.now();
    this.tokens = Math.min(48, this.tokens + (now - this.last) / 100);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }
}

type Peer = ServerWebSocket<CloudSession>;
const credit = Buffer.from([64, 0, 0, 0]);

function send(ws: Peer, kind: number, id: number, body: Buffer) {
  if (ws.readyState === 1 && ws.sendBinary(packet(kind, id, body)) === 0) {
    ws.close(1011, "relay full");
  }
}

function open(ws: Peer, id: number, target: {host: string; port: number}) {
  const state = ws.data;
  const socket = connect({ ...target, family: 4 });
  state.streams.set(id, socket);
  socket.setTimeout(120000, () => socket.destroy());
  socket.on("connect", () => send(ws, 3, id, credit));
  socket.on("data", bytes => {
    if (state.streams.get(id) !== socket) return;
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

// Each UDP mapping uses one connected socket so only its peer can reply.
// The guest tuple is echoed intact, never used as a destination on the Mac.
function datagram(ws: Peer, body: Buffer) {
  if (body.length < 18 || body.length > 1490) return;
  const state = ws.data;
  const header = Buffer.from(body.subarray(0,18));
  const key = header.toString("hex");
  const payload = Buffer.from(body.subarray(18));
  const port = header.readUInt16BE(16);
  const host = header.subarray(10,14).join(".");
  const reply = (bytes: Buffer) => {
    if (state.ready && bytes.length <= 1472) send(ws, DATAGRAM, 0, Buffer.concat([header, bytes]));
  };
  if (port === 53) {
    if (state.resolving >= MAX_STREAMS || !state.admit()) return;
    state.resolving++;
    void dnsReply(payload).then(answer => { if (answer) reply(answer); })
      .finally(() => { state.resolving--; });
    return;
  }
  const existing = state.flows.get(key);
  if (existing) {
    existing.idle.refresh();
    if (!existing.waiting) existing.socket.send(payload);
    else if (existing.waiting.length < 16) existing.waiting.push(payload);
    return;
  }
  if (!port || !publicIPv4(host) || state.flows.size >= MAX_STREAMS || !state.admit()) return;
  const socket = createSocket("udp4");
  const expire = () => {
    if (state.flows.get(key) !== flow) return;
    clearTimeout(flow.idle);
    state.flows.delete(key);
    socket.close();
  };
  const flow: Flow = { socket, idle: setTimeout(expire, 60000), waiting: [payload] };
  state.flows.set(key, flow);
  socket.on("error", expire);
  socket.on("message", bytes => {
    if (state.flows.get(key) !== flow) return;
    flow.idle.refresh();
    reply(bytes);
  });
  socket.connect(port, host, () => {
    if (state.flows.get(key) !== flow) return;
    for (const data of flow.waiting ?? []) socket.send(data);
    flow.waiting = null;
  });
}

export const cloudSocket = {
  maxPayloadLength: 8192,
  backpressureLimit: MAX_PENDING,
  closeOnBackpressureLimit: true,
  idleTimeout: 0,
  message(ws: Peer, data: string | Buffer) {
    const state = ws.data;
    if (!state.ready) {
      if (typeof data !== "string" || !acceptsHello(data)) return ws.close(1008, "route refused");
      state.ready = true;
      ws.sendText(JSON.stringify({ ready: true, routes: [uplink], buffer: 64 }));
      send(ws, 3, 0, credit);
      return;
    }
    if (typeof data === "string" || data.length < 5) return ws.close(1008, "invalid packet");
    const id = data.readUInt32LE(1);
    const body = data.subarray(5);
    if (id === 0 && data[0] === DATAGRAM) return datagram(ws, body);
    const socket = state.streams.get(id);
    if (id === 0) return ws.close(1008, "invalid stream");
    switch (data[0]) {
      case 1: {
        const target = parseConnect(body);
        if (socket) return ws.close(1008, "duplicate stream");
        if (!target || state.streams.size >= MAX_STREAMS || !state.admit()) {
          send(ws, 4, id, Buffer.from([0x48]));
          return;
        }
        open(ws, id, target);
        break;
      }
      case 2:
        if (!socket || socket.destroyed) return;
        if (socket.writableLength > MAX_PENDING) {
          socket.destroy();
          return;
        }
        socket.write(body, () => {
          if (state.streams.get(id) === socket) send(ws, 3, id, credit);
        });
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
    const state = ws.data;
    state.ready = false;
    for (const socket of state.streams.values()) socket.destroy();
    state.streams.clear();
    for (const flow of state.flows.values()) {
      clearTimeout(flow.idle);
      flow.socket.close();
    }
    state.flows.clear();
  },
};
