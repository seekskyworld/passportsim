import { expect, test } from "bun:test";
import { boardConfig, STANDARD_IMAGE } from "./board";

test("boot, play, drop and restore use the same board even without storage", () => {
  const config = boardConfig({ read: () => null, write: () => false });
  const { seed } = JSON.parse(config(STANDARD_IMAGE));
  expect(seed).toBeGreaterThan(0);
  for (const fw of ["play-846-r6842", "local-bin", "official", STANDARD_IMAGE]) {
    expect(JSON.parse(config(fw))).toEqual({ fw, seed, profile: "device", board_session: true });
  }
});

test("adopt a legacy synthetic seed only when the board has none", () => {
  const map = new Map([["passportsim.xiaozhi.seed", "123"]]);
  const store = {read: (k: string) => map.get(k) ?? null, write: (k: string, v: string) => { map.set(k, v); return true; }};
  expect(JSON.parse(boardConfig(store)("default")).seed).toBe(123);
  map.set("passportsim.xiaozhi.seed", "456");
  expect(JSON.parse(boardConfig(store)("other")).seed).toBe(123);
});
