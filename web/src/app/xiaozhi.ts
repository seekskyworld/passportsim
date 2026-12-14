export const XIAOZHI = "play-72-r8159";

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
