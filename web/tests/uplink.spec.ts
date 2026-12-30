import { expect, test } from "@playwright/test";
import { basename } from "node:path";
import { existsSync } from "node:fs";
import { call, holdControl } from "./harness";
import { uplink } from "../src/hostNetwork";

const image = process.env.PEMU_E2E_OWNER_BIN ?? "";
const name = basename(image, ".bin");

test("the BSP demo uses the common uplink and loses access on firmware replacement", async ({ page, baseURL }) => {
  test.skip(new URL(baseURL!).origin !== "http://127.0.0.1:4173" ||
    !existsSync("dist/official.pebundle") || !existsSync(image), "Local preview with demo and PEMU_E2E_OWNER_BIN");
  await page.goto("/?firmware=demo&mode=advanced&lang=zh-CN");
  // The demo links its Wi-Fi driver only when the Wi-Fi card is opened.
  await expect(page.locator(".console")).toContainText("main_task", { timeout: 15000 });
  await page.waitForTimeout(1800);
  for (const key of ["down", "down", "down", "down", "ok"]) {
    await holdControl(page, key, 100);
    await page.waitForTimeout(450);
  }
  const connect = page.locator("[data-action=wifi-cloud]");
  await expect(connect).toBeEnabled({timeout: 20000});
  // Observe the real Worker handshake, without forwarding guest traffic.
  const worker = page.workers().find(w => w.url().endsWith("/worker.js"))!;
  await worker.evaluate(() => {
    class FakeRelay {
      onopen?: () => void;
      onmessage?: (event: { data: unknown }) => void;
      constructor() { Object.assign(globalThis, { detached: false }); setTimeout(() => this.onopen?.(), 5); }
      send(data: unknown) {
        if (typeof data !== "string") return;
        Object.assign(globalThis, { announced: JSON.parse(data) });
        this.onmessage?.({ data: JSON.stringify({ ready: true, buffer: 64 }) });
        this.onmessage?.({ data: new Uint8Array([3,0,0,0,0,64,0,0,0]).buffer });
      }
      close() { Object.assign(globalThis, { detached: true }); }
    }
    Object.defineProperty(globalThis, "WebSocket", { value: FakeRelay });
  });
  await page.route("**/v1/network", route => route.fulfill({ json: { ip: "192.0.2.20", device: "test" } }));
  page.once("dialog", d => d.accept());
  await connect.click();
  await expect(page.locator("[data-host-traffic]")).toBeVisible({timeout: 12000});
  expect(await worker.evaluate(() => Reflect.get(globalThis,"announced"))).toEqual({
    hello: "passportsim-relay", routes: [uplink],
  });
  await expect.poll(async () => {
    const result = await call(page,"wifi_ap",{});
    return result.ok ? result.json : null;
  }).toMatchObject({
    aps: expect.arrayContaining([expect.objectContaining({ssid: "PassportSim-Lab"})]),
  });
  await page.locator("[data-action=pause]").click();
  await expect(page.locator("[data-action=run]")).toBeEnabled();
  await expect(page.locator("[data-host-route]")).toHaveCount(0);
  expect(await worker.evaluate(() => Reflect.get(globalThis,"detached"))).toBe(true);
  await page.locator("[data-action=run]").click();
  await expect(connect).toBeEnabled();
  page.once("dialog", d => d.accept());
  await connect.click();
  await expect(page.locator("[data-host-traffic]")).toBeVisible({timeout: 12000});
  expect(await worker.evaluate(() => Reflect.get(globalThis,"detached"))).toBe(false);
  await page.locator('[data-loader-input="files"]').setInputFiles(image);
  await expect(page.locator("[data-loader]")).toHaveAttribute("data-loader-image", name);
  await expect(page.locator("[data-host-route]")).toHaveCount(0);
  expect(await worker.evaluate(() => Reflect.get(globalThis,"detached"))).toBe(true);
});
