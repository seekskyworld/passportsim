import { expect, test } from "bun:test";
import { xiaozhiSeed, startCloud } from "./xiaozhi";

test("XiaoZhi reuses a browser-local synthetic seed without reading real device identifiers", () => {
  let stored: string | null = null;
  const storage = {read: () => stored, write: (_:string, s:string) => { stored = s; return true; }};
  const seed = xiaozhiSeed(storage);
  expect(seed).toBeGreaterThan(0);
  expect(xiaozhiSeed(storage)).toBe(seed);
  stored = "-1";
  expect(xiaozhiSeed(storage)).toBeGreaterThan(0);
});

test("no Wi-Fi request before the cloud relay is ready, detach after an error", async () => {
  const events:string[] = [];
  await expect(startCloud({
    ready: async () => true,
    enable: async (on) => { events.push(on ? "enable" : "disable"); },
    setup: async () => { events.push("setup"); throw Error("not ready"); },
  })).rejects.toThrow("not ready");
  expect(events).toEqual(["enable","setup","disable"]);
  events.length=0;
  await expect(startCloud({
    ready: async () => false,
    enable: async (on) => { events.push(on ? "enable" : "disable"); },
    setup: async () => { events.push("setup"); },
  }, 1)).rejects.toThrow("relay");
  expect(events).toEqual(["enable","disable"]);
});
