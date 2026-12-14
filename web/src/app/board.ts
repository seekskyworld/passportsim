import type { SafeStorage } from "./prefs";

export const STANDARD_IMAGE = "passport-standard-090-preview3";
const KEY = "passportsim.board.seed";
const LEGACY = "passportsim.xiaozhi.seed";

function validSeed(value: string | null): number | undefined {
  const seed = Number(value);
  return Number.isSafeInteger(seed) && seed > 0 && seed <= 0xffff_ffff ? seed : undefined;
}

/** One synthetic board per site. No real serial numbers or device credentials. */
export function boardConfig(storage: SafeStorage): (fw: string) => string {
  const current = validSeed(storage.read(KEY));
  const seed = current ?? validSeed(storage.read(LEGACY)) ?? (crypto.getRandomValues(new Uint32Array(1))[0] || 1);
  if (!current) storage.write(KEY, String(seed));
  // Keep the seed across flashes even if browser storage is blocked.
  return (fw) => JSON.stringify({ fw, seed, profile: "device", board_session: true });
}
