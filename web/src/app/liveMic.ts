import type { MicRefusal } from "../audio/host";
import type { MicInput } from "../worker/session";
import { Store } from "./store";

export interface MicHost {
  startMicrophone(): Promise<{ok: boolean; reason?: MicRefusal}>;
  stopMicrophone(): void;
}

/** A permission dialog can outlive the firmware that requested it. Never
 * transfer a late stream to the next machine or start a second request. */
export class LiveMic {
  readonly available = new Store(false);
  readonly state = new Store<"off" | "asking" | "on" | "failed">("off");
  readonly refusal = new Store<MicRefusal | null>(null);
  readonly signal = new Store<{peak: number; input: MicInput | null; receiving: boolean} | null>(null);
  private lastReport = -Infinity;
  private accepted: number | null = null;
  private pending = false;
  private active: MicHost | null = null;
  constructor(private readonly host: () => MicHost | null, private readonly notify: (on: boolean) => void) {}

  setAvailable(enabled: boolean) {
    this.available.set(enabled);
    if (!enabled) this.stop();
  }

  // Only aggregate signal levels reach the UI. A browser track can be live
  // while the codec is closed or while the firmware is not in a conversation.
  report(peak: number | undefined, input: MicInput | null, now: number) {
    if (!this.active || peak === undefined || now - this.lastReport < 100) return;
    this.lastReport = now;
    const receiving = !!input?.enabled && this.accepted !== null && input.accepted > this.accepted;
    this.accepted = input?.accepted ?? null;
    this.signal.set({peak: Math.min(1, Math.max(0, peak)), input, receiving});
  }

  async start() {
    if (!this.available.get() || this.pending || this.active) return;
    this.refusal.set(null);
    const host = this.host();
    if (!host) {
      this.state.set("failed");
      return;
    }
    this.pending = true;
    this.state.set("asking");
    try {
      const result = await host.startMicrophone();
      if (this.state.get() !== "asking") {
        if (result.ok) host.stopMicrophone();
        return;
      }
      if (!result.ok) {
        this.refusal.set(result.reason ?? "failed");
        this.state.set("failed");
        return;
      }
      this.active = host;
      this.notify(true);
      this.state.set("on");
    } catch {
      this.active = null;
      host.stopMicrophone();
      if (this.state.get() !== "off") this.state.set("failed");
    } finally {
      this.pending = false;
    }
  }

  stop() {
    const active = this.active;
    this.active = null;
    this.lastReport = -Infinity;
    this.accepted = null;
    this.signal.set(null);
    this.state.set("off");
    if (active) {
      active.stopMicrophone();
      this.notify(false);
    }
  }
}
