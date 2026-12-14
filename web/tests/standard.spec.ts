// Local-only stock package and independently built Key Check fixture.
// No account, physical identifiers or radio bridge required.
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { STANDARD_IMAGE } from "../src/app/board";
import { call, holdControl } from "./harness";

test("Standard board runs stock firmware and survives a firmware swap", async ({ page }) => {
  test.skip(!existsSync("dist/" + STANDARD_IMAGE + ".pebundle") || !existsSync("dist/key-check.bin"),
    "Prepare the default firmware package and build Key Check first");
  test.setTimeout(100_000);
  await page.goto("/?mode=advanced&lang=zh-CN");
  const log = page.locator(".console");
  const cell = page.locator("[data-live-cell]");
  const panel = page.locator("[data-loader]");
  const command = async (name: string, args: unknown) => {
    const reply = await call(page, name, args);
    if (!reply.ok) throw Error(reply.error);
    return reply.json;
  };
  await expect(log).toContainText("page 14->0", { timeout: 30000 });
  await expect(log).toContainText("hardware=standard (no QMI8658A)");
  await expect(cell).toHaveAttribute("data-capacity", "500");
  await holdControl(page, "power", 2100);
  await expect(cell).toHaveAttribute("data-rail", "false");
  await holdControl(page, "power", 600);
  await expect(cell).toHaveAttribute("data-rail", "true");
  await expect.poll(async () => (await log.innerText()).split("page 14->0").length,
    { timeout: 30000 }).toBeGreaterThan(2);

  const record = { type: "text", lang: "en", text: "retail-test" };
  const readCard = () => command("nfc_tap", { ops: [{ op: "readNdef" }] });
  await command("nfc_tap", { ops: [{ op: "writeNdef", ndef: [record] }] });
  await command("env", { battery: { soc: 47, temp_c: 31 } });
  await command("usb", { cable: "out" });
  await expect(cell).toHaveAttribute("data-current", /^-/);
  await page.locator('[data-loader-input="files"]').setInputFiles("dist/key-check.bin");
  await expect(panel).toHaveAttribute("data-loader-image", /^key-check/);
  await expect(cell).toHaveAttribute("data-current", /^-/);
  await expect(cell).toHaveAttribute("data-soc", /^4[67]\d{3}$/);
  expect(await readCard()).toMatchObject({ ops: [{ records: [record] }] });
  await command("usb", { state: "open" });
  await page.locator('[data-action="back-to-demo"]').click();
  await expect(log).toContainText("hardware=standard", { timeout: 25000 });
  await expect(cell).toHaveAttribute("data-soc", /^4[67]\d{3}$/);
  await expect(cell).toHaveAttribute("data-current", /^[1-9]/);
  expect(await readCard()).toMatchObject({ ops: [{ records: [record] }] });
  await page.locator('[data-loader-input="files"]').setInputFiles("dist/key-check.bin");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("passportsim.board.installed"))).toBeTruthy();
  await page.reload();
  await expect(panel).toHaveAttribute("data-loader-image", /^key-check/, { timeout: 20000 });
  await expect(log).toContainText("key=READY", { timeout: 15000 });
  await page.locator('[data-action="back-to-demo"]').click();
  await expect(panel).toHaveAttribute("data-loader-image", STANDARD_IMAGE);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("passportsim.board.installed"))).toBeFalsy();
});
