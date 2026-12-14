// A pinned, local play image only. Exercise the actual guest and a virtual
// central/card reader without a cloud relay, host microphone or real device.
import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { call } from "./harness";
import type { BleScanResult } from "../src/gen/commands/ble_scan";

const image = process.env.PASSPORTSIM_XIAOZHI_BIN;
const digest = "bf7418b79dab9c7f6c4fb7c0340cbffd3d85afcf29156ca682e023de2f02cfdf";
const download = "/api/download/official/xiaozhi-ai-chatbot";

test("play 72 broadcasts, serves GATT and keeps the passive card across brownout", async ({ page }) => {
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
