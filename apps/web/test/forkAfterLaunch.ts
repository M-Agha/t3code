// Fork (Catch up): the first page load at / shows the catch-up page, where upstream opens a draft
// (FORK.md, "The catch-up page"). Upstream's tests start after that launch.
import { endLaunch } from "~/lastShownThread";

endLaunch();
