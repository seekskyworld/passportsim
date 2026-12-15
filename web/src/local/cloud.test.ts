import { expect, test } from "bun:test";
import { allowedUpgrade, acceptsHello, parseConnect, packet } from "./cloud";

test("only the local page can upgrade a XiaoZhi connection", () => {
  const host = "127.0.0.1:4173";
  expect(allowedUpgrade(host, "http://" + host, 4173)).toBe(true);
  for (const origin of [null,"null","https://example.com","http://127.0.0.1:4174"]) {
    expect(allowedUpgrade(host, origin, 4173)).toBe(false);
  }
  expect(allowedUpgrade("example.org:4173","http://example.org:4173",4173)).toBe(false);
});

test("the relay refuses extra routes and arbitrary TCP targets", () => {
  const route = {port:443, host_port:17443};
  const hello = (routes:unknown[]) => JSON.stringify({hello:"passportsim-relay",routes});
  expect(acceptsHello(hello([route]))).toBe(true);
  expect(acceptsHello(hello([route,route]))).toBe(false);
  expect(acceptsHello(hello([{port:443, host_port:80}]))).toBe(false);
  expect(acceptsHello("garbage")).toBe(false);
  const dest = (port:number,name:string) => Buffer.concat([Buffer.from([1,port&255,port>>8]), Buffer.from(name)]);
  expect(parseConnect(dest(443,"host.emu.internal"))).toBe(true);
  expect(parseConnect(dest(80,"host.emu.internal"))).toBe(false);
  expect(parseConnect(dest(443,"example.com"))).toBe(false);
  expect(parseConnect(Buffer.alloc(0))).toBe(false);
  expect([...packet(3,0x1234,Buffer.from([64,0,0,0]))]).toEqual([3,52,18,0,0,64,0,0,0]);
});

test("the host bridge selects only one pinned HTTPS service", () => {
  const hello = (host_port: number) => JSON.stringify({ hello: "passportsim-relay", routes: [{ port: 443, host_port }] });
  expect(acceptsHello(hello(18443))).toBe(true);
  expect(acceptsHello(hello(17443))).toBe(true);
  expect(acceptsHello(hello(19443))).toBe(false);
  expect(acceptsHello(hello(80))).toBe(false);
});
