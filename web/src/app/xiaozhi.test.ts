import { expect, test } from "bun:test";
import { startCloud } from "./xiaozhi";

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

test("a failed relay attachment is also rolled back", async () => {
  const changes: boolean[] = [];
  await expect(startCloud({
    enable: async (on) => { changes.push(on); if (on) throw Error("interrupted"); },
    ready: async () => true,
    setup: async () => { throw Error("must not provision"); },
  })).rejects.toThrow("interrupted");
  expect(changes).toEqual([true, false]);
});
