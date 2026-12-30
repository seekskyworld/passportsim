import { createSocket } from "node:dgram";
import { lookup } from "node:dns/promises";
import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";

// Ask the kernel for its default IPv4 source without sending a probe or
// depending on any one application server. This is not a reachability test.
export function checkRoute(): Promise<{ ip: string; device: string }> {
  return new Promise((resolve, reject) => {
    const socket = createSocket("udp4");
    socket.once("error", error => { socket.close(); reject(error); });
    socket.connect(53, "1.1.1.1", () => {
      const ip = socket.address().address;
      socket.close();
      const device = Object.entries(networkInterfaces()).find(([, addresses]) =>
        addresses?.some(a => a.address === ip))?.[0] ?? "";
      if (!device || ip.startsWith("127.") || ip === "0.0.0.0") reject(Error("no route"));
      else resolve({ ip, device });
    });
  });
}

// Check numeric endpoints again at socket creation, including literal IPs.
// Never hand a guest-supplied name to connect() for a second resolution.
export function publicIPv4(ip: string): boolean {
  if (!isIPv4(ip)) return false;
  const [a,b,c] = ip.split(".").map(Number) as [number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) || ip === "168.63.129.16") return false;
  return !Object.values(networkInterfaces()).some(list => list?.some(i => i.address === ip));
}

async function addresses(name: string): Promise<string[]> {
  const result = await lookup(name + ".", { all: true, family: 4 });
  return result.map(r => r.address);
}

// A single uncompressed IN question. Do not copy EDNS, arbitrary records or
// host search suffixes. No AAAA results until the virtual LAN supports IPv6.
export async function dnsReply(q: Buffer, resolve = addresses): Promise<Buffer | null> {
  if (q.length < 17 || q.length > 1472 || (q.readUInt16BE(2) & 0xf800) || q.readUInt16BE(4) !== 1) return null;
  let at = 12;
  const labels: string[] = [];
  while (q[at] !== 0) {
    const n = q[at++];
    if (!n || n > 63 || at + n > 266) return null;
    const label = q.toString("latin1", at, at + n);
    if (!/^[a-z0-9_-]+$/i.test(label)) return null;
    labels.push(label);
    at += n;
  }
  if (at + 5 > q.length || q.readUInt16BE(at + 3) !== 1) return null;
  const type = q.readUInt16BE(at + 1);
  const name = labels.join(".").toLowerCase();
  let address: string | undefined;
  let code = 0;
  if (labels.length < 2 || /[.](local|lan|internal|localhost|home|arpa|invalid|test)$/.test(name)) code = 3;
  else if (type === 1) {
    try {
      address = (await resolve(name)).find(publicIPv4);
      if (!address) code = 3;
    } catch (error) {
      code = (error as NodeJS.ErrnoException).code === "ENOTFOUND" ? 3 : 2;
    }
  }
  const reply = Buffer.from(q.subarray(0, at + 5));
  reply.writeUInt16BE(0x8080 | (q.readUInt16BE(2) & 0x100) | code, 2);
  reply.fill(0, 6, 12);
  if (!address) return reply;
  reply.writeUInt16BE(1, 6);
  return Buffer.concat([reply, Buffer.from([0xc0,12,0,1,0,1,0,0,0,30,0,4,...address.split(".").map(Number)])]);
}
