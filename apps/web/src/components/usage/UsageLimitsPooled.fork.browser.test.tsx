// Fork: FORK.md, "Usage limits of many accounts".
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-01-01T00:00:00.000Z";
const account = (_: unknown, at: number) => ({
  id: `${"abcd"[at]} · read 19:2${at}`,
  driver: ProviderDriverKind.make("claudeAgent"),
  usageLimits: {
    checkedAt,
    windows: [
      {
        id: "seven_day",
        kind: "weekly" as const,
        label: "Weekly",
        usedPercent: 10 + at,
        resetsAt: "2026-01-04T00:00:00.000Z",
        windowDurationMins: 7 * 24 * 60,
      },
    ],
  },
});

it.each([
  [3, "in the bar, as upstream has it", false],
  [4, "in a list under it", true],
])("on a wide page the names of %i accounts stand whole %s", async (count, _, isList) => {
  // The narrowest whose bar upstream calls wide, 672 px.
  await page.viewport(906, 900);
  const source = {
    id: UsageLimitSourceId.make("accounts"),
    kind: "cliproxy" as const,
    label: "Accounts",
    checkedAt,
    accounts: Array.from({ length: count }, account),
  };
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={Date.parse(checkedAt)}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              {
                entry: { target: { label: "Local" } },
                serverConfig: { providers: [], usageLimitSources: [source] },
              },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );
  await vi.waitFor(() => {
    const shown = screen
      .getByText(/^[a-d] · read 19:2\d$/)
      .elements()
      .filter((name) => name.checkVisibility());
    expect(shown).toHaveLength(count);
    expect(shown.filter((name) => name.scrollWidth > name.clientWidth)).toEqual([]);
    const [first, second] = shown.map((name) => name.getBoundingClientRect().top);
    expect(first !== second).toBe(isList);
  });
});
