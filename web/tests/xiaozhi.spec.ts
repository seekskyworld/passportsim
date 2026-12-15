// A pinned, local play image only. Exercise the actual guest and a virtual
// central/card reader without a cloud relay, host microphone or real device.
import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { call, holdControl } from "./harness";
import type { BleScanResult } from "../src/gen/commands/ble_scan";

const image = process.env.PASSPORTSIM_XIAOZHI_BIN;
const digest = "bf7418b79dab9c7f6c4fb7c0340cbffd3d85afcf29156ca682e023de2f02cfdf";
const download = "/api/download/official/xiaozhi-ai-chatbot";

test.beforeEach(async ({ page }) => {
  test.skip(!image, "set PASSPORTSIM_XIAOZHI_BIN to play 72 revision 8159");
  const body = readFileSync(image!);
  expect(createHash("sha256").update(body).digest("hex")).toBe(digest);
  const headers = { "x-play-relay": "1" };
  await page.route("**/play-site/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/play-site" + download) {
      return route.fulfill({ headers, body, contentType: "application/octet-stream" });
    }
    expect(path).toBe("/play-site/api/plays/id/72");
    return route.fulfill({ headers, json: { ok: true, play: {
      id: 72, revisionId: 8159, title: { zh: "小智", en: "XiaoZhi" },
      firmware: { available: true, size: body.length, sha256: digest, url: download, format: "esp-merged-0x0" },
    } } });
  });
  await page.goto("/?mode=advanced&lang=zh-CN&install=72");
  await page.locator("dialog button[type=submit]").click();
  await expect(page.locator(".console")).toContainText("Open codec device OK", { timeout: 30000 });

});

test("play 72 broadcasts, serves GATT and keeps the passive card across brownout", async ({ page }) => {
  const command = async (name: string, args: unknown) => {
    const reply = await call(page, name, args);
    if (!reply.ok) throw Error(reply.error);
    return reply.json;
  };
  const scan = await command("ble_scan", { duration_ms: 200 }) as BleScanResult;
  expect(scan.heard).toBeGreaterThan(0);
  expect(scan.found?.[0]?.connectable).toBe(true);
  expect(await command("ble_connect", { addr: scan.found![0]!.addr, mtu: 128 }))
    .toMatchObject({ connected: true, mtu: 128 });
  const prefix = "54524145-4341-5244-0000-0000000000";
  expect(await command("ble_gatt", { op: "discover" })).toMatchObject({
    status: "ok", tree: expect.arrayContaining([expect.objectContaining({
      uuid: prefix + "00",
      children: expect.arrayContaining(["10", "11", "12", "13", "14"].map(
        (id) => expect.objectContaining({ uuid: prefix + id }),
      )),
    })]),
  });
  expect(await command("ble_gatt", { op: "read", uuid: prefix + "13" }))
    .toMatchObject({ status: "ok", value: "010000000000000000" });
  expect(await command("ble_connect", { disconnect: true }))
    .toMatchObject({ connected: false });
  // The guest resumes advertising from its asynchronous disconnect callback.
  expect(await command("ble_scan", { duration_ms: 250 }))
    .toMatchObject({ radio: { state: "advertising" }, outcome: "heard" });

  const record = { type: "text", text: "local-test", lang: "en" };
  await command("nfc_tap", { ops: [{ op: "writeNdef", ndef: [record] }] });
  const read = () => command("nfc_tap", { ops: [{ op: "readNdef" }] });
  expect(await read()).toMatchObject({ ops: [{ records: [record] }] });

  const cell = page.locator("[data-live-cell]");
  await command("env", { battery: { soc: 50 } });
  await expect(cell).toHaveAttribute("data-current", /^[1-9]\d*$/);
  await command("usb", { cable: "out" });
  await expect(cell).toHaveAttribute("data-current", /^-\d+$/);
  await expect(page.locator('[data-usb="U0"]')).toHaveAttribute("aria-pressed", "true");
  await command("usb", { cable: "in" });
  await command("env", { battery: { soc: 0 } });
  await expect(cell).toHaveAttribute("data-current", /^[1-9]\d*$/);
  await expect(cell).toHaveAttribute("data-rail", "true");
  await command("usb", { cable: "out" });
  await expect(cell).toHaveAttribute("data-rail", "false");
  await expect(cell).toHaveAttribute("data-current", "0");
  expect(await read()).toMatchObject({ ops: [{ records: [record] }] });
  await command("usb", { cable: "in" });
  await expect(page.locator('[data-usb="U1"]')).toHaveAttribute("aria-pressed", "true");
  await expect(cell).toHaveAttribute("data-current", "200");
  await command("usb", { client: "open" });
  const bootCount = async () => (await page.locator(".console").innerText()).split("Open codec device OK").length - 1;
  const before = await bootCount();
  const reboot = await command("power", { op: "press" }) as {
    input: { press_vt_us: number; release_vt_us: number };
  };
  expect(reboot.input.release_vt_us - reboot.input.press_vt_us).toBe(600_000);
  await expect.poll(bootCount, { timeout: 15000 }).toBeGreaterThan(before);
  await expect(cell).toHaveAttribute("data-rail", "true");
});

test("computer uplink requires consent and shows separate host and guest addresses", async ({ page, baseURL }) => {
  test.skip(new URL(baseURL!).origin !== "http://127.0.0.1:4173", "Loopback host networking only");
  test.setTimeout(70_000);
  const connect = page.locator("[data-action=wifi-cloud]");
  await expect(connect).toBeEnabled();
  let probes = 0;
  await page.route("**/v1/network", async route => {
    probes++;
    await route.fulfill(probes === 1 ? { status: 503, json: null } : { json: { ip: "192.0.2.25", device: "en0" } });
  });
  // Replace the worker socket before enabling any network access. Only supply
  // the relay handshake and credit. Nothing the guest sends leaves this test.
  const worker = page.workers().find(w => w.url().endsWith("/worker.js"))!;
  await worker.evaluate(() => {
    class LocalRelay {
      onopen?: () => void;
      onmessage?: (event: { data: unknown }) => void;
      constructor() { setTimeout(() => this.onopen?.(), 5); }
      send(packet: unknown) {
        if (typeof packet !== "string") return;
        this.onmessage?.({ data: JSON.stringify({ ready: true, buffer: 64 }) });
        this.onmessage?.({ data: new Uint8Array([3,0,0,0,0,64,0,0,0]).buffer });
      }
      close() {}
    }
    Object.defineProperty(globalThis, "WebSocket", { value: LocalRelay });
  });
  await page.waitForTimeout(4800);
  await holdControl(page, "ok", 180);
  await expect(connect).toBeEnabled({ timeout: 15000 });
  await expect(page.locator("[data-host-network]")).toContainText("192.168.4.1");
  page.once("dialog", d => d.dismiss());
  await connect.click();
  expect(probes).toBe(0);
  page.once("dialog", d => d.accept());
  await connect.click();
  await expect(page.locator("[data-host-network] [role=alert]")).toBeVisible();
  await expect(page.locator("[data-host-route]")).toHaveCount(0);
  page.once("dialog", d => d.accept());
  await connect.click();
  await expect(page.locator("[data-host-route]")).toContainText("192.0.2.25");
  await expect(page.locator("[data-guest-ip]")).toHaveAttribute("data-guest-ip", "10.23.0.100", { timeout: 20000 });
  await expect(page.locator(".console")).toContainText("sta ip: 10.23.0.100");
  await connect.click();
  await expect(page.locator("[data-host-route]")).toHaveCount(0);
  await expect(connect).toBeEnabled();
  const network = await call(page, "net_http", { op: "status" });
  expect(network.ok && network.json).toMatchObject({ lan: { bridge: { attached: false } } });
  expect(probes).toBe(2);
});

test("a merged image explains the missing UI tree and receives synthetic microphone input", async ({ page }) => {
  await page.locator("#tab-ui-tree").click();
  const note = page.locator("[data-ui-no-elf]");
  await expect(note).toContainText("ELF");
  await expect(note).not.toContainText("E_STATE");
  await page.evaluate(() => {
    let denied = true;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        if (denied) {
          denied = false;
          throw new DOMException("Denied", "NotAllowedError");
        }
        const context = new AudioContext();
        const amp = context.createGain();
        const osc = context.createOscillator();
        const dest = context.createMediaStreamDestination();
        amp.gain.value = 0;
        osc.connect(amp).connect(dest);
        osc.start();
        await context.resume();
        Reflect.set(window, "testAmp", amp);
        return dest.stream;
      },
    });
  });
  const gain = (value: number) => page.evaluate(v => {
    (Reflect.get(window, "testAmp") as GainNode).gain.value = v;
  }, value);
  page.once("dialog", dialog => dialog.accept());
  const board = page.locator("[data-board]");
  const toggle = board.locator("[data-action=mic-toggle]");
  const status = board.locator("[data-mic-status]");
  await toggle.click();
  await expect(board.getByRole("alert")).toContainText("系统隐私设置");
  await expect(status).toHaveCount(0);
  page.once("dialog", dialog => dialog.accept());
  await toggle.click();
  await expect(board.getByRole("alert")).toHaveCount(0);
  await expect(status).toContainText("未检测到声音");
  await gain(0.23);
  await expect(status).toContainText("模拟设备正在接收音频", { timeout: 12000 });
  await expect.poll(() => board.locator("[data-mic-level]").evaluate(el => (el as HTMLMeterElement).value)).toBeGreaterThan(-25);
  await gain(0);
  await expect(status).toContainText("未检测到声音");
  await toggle.click();
  await expect(status).toHaveCount(0);
});
