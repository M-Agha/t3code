// oxlint-disable t3code/no-mock-soup-in-tests -- the whole app over a fake socket, the one layer mocked, as in ChatView.fork.browser.test.tsx.
import "../../test/longVersion";
import type * as Context from "effect/Context";
import { vi } from "vite-plus/test";

// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import type { FakeDriver } from "../../test/fakeEnvironment";
import { checkPhoneScreens } from "../../test/phoneCheck";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

checkPhoneScreens(0);
