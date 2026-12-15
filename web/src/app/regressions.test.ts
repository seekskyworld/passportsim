// Deterministic properties. No network, host storage or audio devices.
import { expect, test } from "bun:test";
import { MicCapture } from "../audio/capture";
import { SharedRingTransport } from "../audio/transport";
import { InputStamper } from "../worker/input";
import { LoadKind } from "../worker/layout";
import { boardConfig } from "./board";
import { BUNDLE_MAGIC, carriesAppElf } from "./load";
import { LiveMic } from "./liveMic";
import { UiTreeFollower, type ReadOutcome } from "./panels/uiTree";
import { downloadPlay, parsePlayRef, playPageUrl, sha256Hex } from "./play";
import { startCloud } from "./uplink";

function generator(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
}

test("every flash preserves the selected board and the device timing profile", () => {
  const next = generator(42);
  for (const stored of ["0", "-1", "", "4294967296", "1", "4294967295", null]) {
    const boot = boardConfig({ read: () => stored, write: () => false });
    const { seed } = JSON.parse(boot("initial"));
    expect(seed).toBeGreaterThan(0);
    expect(seed).toBeLessThanOrEqual(0xffff_ffff);
    for (let i = 0; i < 100; i++) {
      const fw = "play-" + next();
      expect(JSON.parse(boot(fw))).toEqual({ fw, seed, profile: "device", board_session: true });
    }
  }
});

test("play IDs round-trip and altered downloads do not reach the board", async () => {
  const next = generator(846);
  for (let i = 0; i < 64; i++) {
    const id = next() % 999999999 + 1;
    expect(parsePlayRef(playPageUrl(id))).toEqual({ ok: true, id });
    expect(parsePlayRef(String(id))).toEqual({ ok: true, id });
    const bytes = Uint8Array.from({ length: 2 + next() % 512 }, () => next() & 255);
    bytes[0] = 0xe9;
    const meta = { id, revision: i, title: { zh: "", en: "" }, path: "/api/download/example",
      size: bytes.length, sha256: await sha256Hex(bytes) };
    const read = () => downloadPlay(meta, { base: "/", fetch: async () =>
      new Response(bytes, { headers: { "x-play-relay": "1" } }) }, () => {}, () => 0);
    expect((await read()).ok).toBe(true);
    const pos = next() % bytes.length;
    bytes[pos] = bytes[pos]! ^ (1 << (i % 8));
    expect((await read()).ok).toBe(false);
  }
});

test("only an app ELF asset or manifest role enables the tree, never payload text", () => {
  const encoder = new TextEncoder();
  for (const role of ["app_elf", "bootloader", "flash", "app", "elf"]) {
    const manifest = encoder.encode('role = "' + role + '"\n');
    const bytes = new Uint8Array(12 + manifest.length + 32);
    bytes.set(encoder.encode(BUNDLE_MAGIC));
    new DataView(bytes.buffer).setUint32(8, manifest.length, true);
    bytes.set(manifest, 12);
    bytes.set(encoder.encode('role = "app_elf"\n'), 12 + manifest.length);
    for (let len = 0; len <= bytes.length; len++) {
      const asset = { kind: LoadKind.MergedFlash, bytes: bytes.slice(0, len) };
      const image = { name: "image", notes: [], assets: [asset] };
      expect(carriesAppElf(image)).toBe(role === "app_elf" && len >= 12 + manifest.length);
      expect(carriesAppElf({ ...image, assets: [asset, { kind: LoadKind.AppElf, bytes }] })).toBe(true);
    }
  }
});

test("relay setup waits for readiness and detaches once on each failure path", async () => {
  for (const failure of ["enable", "ready", "timeout", "setup", "none"]) {
    const events: string[] = [];
    const step = (name: string) => {
      events.push(name);
      if (name === failure) throw Error(name);
    };
    const op = startCloud({
      enable: async on => step(on ? "enable" : "disable"),
      ready: async () => { step("ready"); return failure !== "timeout"; },
      setup: async () => step("setup"),
    }, 1);
    if (failure === "none") await op;
    else await expect(op).rejects.toThrow();
    const expected = ["enable"];
    if (failure !== "enable") expected.push("ready");
    if (failure === "none" || failure === "setup") expected.push("setup");
    if (failure !== "none") expected.push("disable");
    expect(events).toEqual(expected);
  }
});

test("stop or power loss at any point cancels a pending permission, even on wake", async () => {
  for (let trace = 0; trace < 256; trace++) {
    let releases = 0;
    let starts = 0;
    const permission = Promise.withResolvers<{ok: boolean}>();
    const mic = new LiveMic(() => ({
      startMicrophone: () => permission.promise,
      stopMicrophone: () => { releases++; },
    }), on => { if (on) starts++; });
    mic.setAvailable(true);
    const pending = mic.start();
    let cancelled = false;
    for (let i = 0; i < 8; i += 2) {
      switch ((trace >> i) & 3) {
        case 0: mic.stop(); cancelled = true; break;
        case 1: mic.setAvailable(false); cancelled = true; break;
        case 2: mic.setAvailable(true); break;
        case 3: await mic.start(); break;
      }
    }
    permission.resolve({ ok: true });
    await pending;
    expect(starts).toBe(cancelled ? 0 : 1);
    expect(releases).toBe(cancelled ? 1 : 0);
    mic.stop();
    expect(releases).toBe(1);
    expect(mic.signal.get()).toBeNull();
  }
});

test("sample order is preserved through arbitrary chunk and RX slot boundaries", () => {
  const next = generator(72);
  const ring = SharedRingTransport.create(1024);
  const stamper = new InputStamper();
  const capture = new MicCapture(ring, stamper);
  const expected: number[] = [];
  for (let i = 0; i < 128; i++) {
    const slots = 1 + ((next() >> 8) & 1);
    capture.setChannels(slots);
    const input = Int16Array.from({ length: 1 + next() % 480 }, () => next());
    for (const sample of input) {
      expected.push(sample);
      if (slots === 2) expected.push(sample);
    }
    ring.push(input);
    capture.drain();
  }
  capture.flush();
  const actual: number[] = [];
  for (const [seq, event] of (stamper.drain(0n) ?? []).entries()) {
    expect(event.a).toBe(seq);
    const buf = event.payload!;
    actual.push(...new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2));
  }
  expect(actual).toEqual(expected);
});

test("no stale UI tree or error survives an image change while a read is pending", async () => {
  for (const ok of [true, false]) {
    for (let resets = 1; resets <= 16; resets++) {
      const answer = Promise.withResolvers<ReadOutcome>();
      const events: string[] = [];
      let calls = 0;
      const follower = new UiTreeFollower({
        read: () => { calls++; return answer.promise; },
        now: () => 0,
        schedule: () => { throw Error("no timer for a hidden tree"); },
        onState: state => { if (state.rev !== null) events.push("stale"); },
        onError: error => { if (error !== null) events.push(error); },
      });
      follower.setVisible(true);
      follower.setVisible(false);
      for (let i = 0; i < resets; i++) {
        follower.reset();
        follower.changed();
      }
      answer.resolve(ok ? { ok, json: { ui_rev: 1, text: "old" } }
        : { ok, code: "E_STATE", message: "missing ELF" });
      await answer.promise;
      expect(events).toEqual([]);
      expect(calls).toBe(1);
    }
  }
});

test("a capture counter alone cannot signal reception on a closed or unchanged input", async () => {
  const mic = new LiveMic(() => ({
    startMicrophone: async () => ({ ok: true }),
    stopMicrophone: () => {},
  }), () => {});
  mic.setAvailable(true);
  await mic.start();
  const next = generator(8159);
  let previous = 0;
  for (let i = 0; i < 512; i++) {
    const accepted = (next() >>> 8) % 16;
    const enabled = (next() & 256) !== 0;
    const peak = (next() % 8000) / 4000;
    mic.report(peak, { rate: 16000, slots: 2, enabled, accepted }, i * 101);
    expect(mic.signal.get()?.receiving).toBe(i > 0 && enabled && accepted > previous);
    expect(mic.signal.get()?.peak).toBe(Math.min(1, peak));
    previous = accepted;
  }
  mic.stop();
  expect(mic.signal.get()).toBeNull();
});
