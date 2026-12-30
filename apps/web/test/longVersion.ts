// Fork (FORK.md, "Every main screen at phone size"): the app's version as a build of ours has it, 40
// characters. Import it first: the app reads its version once, on load.
import { vi } from "vite-plus/test";

export const LONG_VERSION = "0.1.19-fork.20261227.6872.20261229215817";
vi.stubEnv("APP_VERSION", LONG_VERSION);
