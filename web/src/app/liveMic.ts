import { Store } from "./store";

export interface MicHost {
  startMicrophone(): Promise<{ok: boolean}>;
  stopMicrophone(): void;
}

/** A permission dialog can outlive the firmware that requested it. Never
 * transfer a late stream to the next machine or start a second request. */
export class LiveMic {
  readonly available = new Store(false);
  readonly state = new Store<"off" | "asking" | "on" | "failed">("off");
  private pending = false;
  private active: MicHost | null = null;
  constructor(private readonly host: () => MicHost | null, private readonly notify: (on: boolean) => void) {}

  setAvailable(enabled: boolean) {
    this.available.set(enabled);
    if (!enabled) this.stop();
  }

  async start() {
    if (!this.available.get() || this.pending || this.active) return;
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
    this.state.set("off");
    if (active) {
      active.stopMicrophone();
      this.notify(false);
    }
  }
}
