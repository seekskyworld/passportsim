import { expect, test } from "bun:test";
import { allowedUpgrade, acceptsHello, parseConnect, packet, cloudSocket, CloudSession } from "./cloud";
import { publicIPv4, dnsReply } from "./internet";
import { uplink } from "../hostNetwork";

test("only the exact local preview origin can upgrade", () => {
  const host = "127.0.0.1:4173";
  expect(allowedUpgrade(host, "http://" + host, 4173)).toBe(true);
  for (const origin of [null,"null","https://example.com","http://127.0.0.1:4174"]) {
    expect(allowedUpgrade(host, origin, 4173)).toBe(false);
  }
  expect(allowedUpgrade("example.org:4173","http://example.org:4173",4173)).toBe(false);
});

test("only one explicit uplink, independent of guest destinations", () => {
  const hello = (routes:unknown[]) => JSON.stringify({hello:"passportsim-relay",routes});
  expect(acceptsHello(hello([uplink]))).toBe(true);
  expect(acceptsHello(hello([uplink,uplink]))).toBe(false);
  expect(acceptsHello(hello([{port:443, host_port:17443}]))).toBe(false);
  expect(acceptsHello("garbage")).toBe(false);
  expect([...packet(3,0x1234,Buffer.from([64,0,0,0]))]).toEqual([3,52,18,0,0,64,0,0,0]);
});

const dest = (port:number,name:string) => Buffer.concat([Buffer.from([1,port&255,port>>8]), Buffer.from(name)]);
test("numeric destinations only, blocking local, reserved and metadata addresses", () => {
  for (const host of ["127.0.0.1","10.0.0.1","172.19.2.5","192.168.1.8","100.64.0.1","0.0.0.0",
    "168.63.129.16","169.254.169.254","198.18.0.1","224.0.0.1","255.255.255.255","127.1",
    "localhost","0x7f000001","example.com","1.1.1.1\0","::ffff:127.0.0.1"]) {
    expect(publicIPv4(host)).toBe(false);
    expect(parseConnect(dest(443,host))).toBeNull();
  }
  for (const port of [80,443,1883,8883,61555]) {
    expect(parseConnect(dest(port,"1.1.1.1"))).toEqual({port,host:"1.1.1.1"});
  }
  expect(parseConnect(dest(0,"1.1.1.1"))).toBeNull();
  expect(parseConnect(Buffer.alloc(0))).toBeNull();
});

test("DNS A uses the host resolver, excludes private answers and preserves question ID", async () => {
  const question = Buffer.from("123401000001000000000000076578616d706c65036f72670000010001","hex");
  const answer = await dnsReply(question,async name => name === "example.org" ? ["10.0.0.2","8.8.4.4"] : []);
  expect(answer?.readUInt16BE(0)).toBe(0x1234);
  expect(answer?.readUInt16BE(6)).toBe(1);
  expect(answer?.subarray(-4).join(".")).toBe("8.8.4.4");
  const denied = await dnsReply(question,async () => ["127.0.0.1"]);
  expect(denied?.readUInt16BE(6)).toBe(0);
  expect(denied?.readUInt16BE(2)! & 15).toBe(3);
  question[12] = 0xc0;
  expect(await dnsReply(question)).toBeNull();
});

test("a refused connection cannot tear down other guest flows", () => {
  const data = new CloudSession();
  const sent: Buffer[] = [];
  const peer = { data,readyState:1,sendText:()=>1,sendBinary:(b:Buffer)=>sent.push(b) } as unknown as Parameters<typeof cloudSocket.message>[0];
  cloudSocket.message(peer,JSON.stringify({hello:"passportsim-relay",routes:[uplink]}));
  cloudSocket.message(peer,packet(1,3,dest(80,"10.0.0.1")));
  expect(sent.at(-1)).toEqual(packet(4,3,Buffer.from([0x48])));
  const hdr = Buffer.from("0200000000010a170064c0a801010123007b","hex");
  cloudSocket.message(peer,packet(5,0,hdr));
  expect(data.flows.size).toBe(0);
  expect(data.ready).toBe(true);
  cloudSocket.close(peer);
  expect(data.ready).toBe(false);
});
