import { expect, test } from "bun:test";
import { LiveMic } from "./liveMic";

test("no implicit capture and stopping releases hardware and worker", async () => {
  const events: string[] = [];
  const mic = new LiveMic(() => ({
    startMicrophone: async () => { events.push("request"); return {ok:true}; },
    stopMicrophone: () => events.push("release"),
  }), (on) => events.push(on ? "micStart" : "micEnd"));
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
  const pending = mic.start();
  mic.stop();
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
  await mic.start();
  expect(mic.state.get()).toBe("failed");
});
