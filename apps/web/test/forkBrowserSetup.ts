import { vi } from "vite-plus/test";

/** For a wait whose caller names no limit. A case has 15 s in all. */
const WAIT_MS = 5_000;

type Limits = Parameters<typeof vi.waitFor>[1];
const patient = (limits: Limits): Limits =>
  typeof limits === "number" ? limits : { ...limits, timeout: limits?.timeout ?? WAIT_MS };

// Vitest gives each of these one second, and a busy machine can take longer to draw a frame: a case then
// fails with nothing wrong. `expect.element` needs none of this, it waits for as long as its case has left.
const { waitFor, waitUntil } = vi;
vi.waitFor = vi.defineHelper((callback, limits) => waitFor(callback, patient(limits)));
vi.waitUntil = vi.defineHelper((callback, limits) => waitUntil(callback, patient(limits)));
vi.setConfig({ expect: { poll: { timeout: WAIT_MS } } });
