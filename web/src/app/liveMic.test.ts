import { expect, test } from "bun:test";
import { LiveMic } from "./liveMic";

test("no implicit capture and stopping releases hardware and worker", async () => {
  const events: string[] = [];
  const mic = new LiveMic(() => ({
    startMicrophone: async () => { events.push("request"); return {ok:true}; },
    stopMicrophone: () => events.push("release"),
  }), (on) => events.push(on ? "micStart" : "micEnd"));
  mic.setAvailable(true);
  expect(events).toEqual([]);
  await mic.start();
  expect(mic.state.get()).toBe("on");
  mic.stop();
  mic.stop();
  expect(events).toEqual(["request","micStart","release","micEnd"]);
});

test("a late permission grant cannot feed a replacement firmware", async () => {
  const events:string[] = [];
  let allow!: (result:{ok:true}) => void;
  const mic = new LiveMic(() => ({
    startMicrophone: () => new Promise<{ok:true}>((resolve) => { allow = resolve; }),
    stopMicrophone: () => events.push("release"),
  }), () => events.push("worker"));
  mic.setAvailable(true);
  const pending = mic.start();
  mic.setAvailable(false);
  mic.setAvailable(true);
  allow({ok:true});
  await pending;
  expect(mic.state.get()).toBe("off");
  expect(events).toEqual(["release"]);
});

test("a refused permission leaves the worker off", async () => {
  const mic = new LiveMic(() => ({
    startMicrophone: async () => ({ok:false}),
    stopMicrophone: () => {},
  }), () => { throw Error("should not start"); });
  mic.setAvailable(true);
  await mic.start();
  expect(mic.state.get()).toBe("failed");
});

test("capture needs a powered, running machine and never restarts on wake", async () => {
  const events: string[] = [];
  const mic = new LiveMic(() => ({
    startMicrophone: async () => { events.push("request"); return { ok: true }; },
    stopMicrophone: () => events.push("release"),
  }), on => events.push(on ? "micStart" : "micEnd"));
  await mic.start();
  expect(events).toEqual([]);
  mic.setAvailable(true);
  await mic.start();
  mic.setAvailable(false);
  mic.setAvailable(false);
  await mic.start();
  mic.setAvailable(true);
  expect(mic.state.get()).toBe("off");
  expect(events).toEqual(["request", "micStart", "release", "micEnd"]);
});
