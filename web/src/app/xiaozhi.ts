import type { SafeStorage } from "./prefs";

export const XIAOZHI = "play-72-r8159";
const KEY = "passportsim.xiaozhi.seed";

export function xiaozhiSeed(storage: SafeStorage): number {
  const old = Number(storage.read(KEY));
  if (Number.isSafeInteger(old) && old > 0 && old <= 0xffff_ffff) return old;
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
  storage.write(KEY, String(seed));
  return seed;
}

interface CloudSetup {
  enable(on: boolean): Promise<void>;
  ready(): Promise<boolean>;
  setup(): Promise<void>;
}

export async function startCloud(steps: CloudSetup, attempts = 35): Promise<void> {
  await steps.enable(true);
  try {
    for (let i = 0; i < attempts; i++) {
      if (await steps.ready()) return await steps.setup();
      if (i + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error("relay unavailable");
  } catch (error) {
    await steps.enable(false);
    throw error;
  }
}
