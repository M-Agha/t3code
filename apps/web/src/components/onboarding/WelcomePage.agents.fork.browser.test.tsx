// Fork (Telemetry off by default): the fork's case of WelcomePage.agents.browser.test.tsx.
import "~/index.css";

import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TelemetryTier } from "@t3tools/contracts/settings";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { telemetryFleet } from "../../lib/telemetryFleet";
import { WelcomePage } from "./WelcomePage";

const primaryId = EnvironmentId.make("primary");

const pageText = () => document.body.textContent ?? "";

/** The computer's server reports `tier`, with nothing locking it. */
const reportTier = (tier: TelemetryTier) =>
  vi.spyOn(telemetryFleet, "hostsAtom", "get").mockReturnValue(
    Atom.make([
      {
        environmentId: primaryId,
        label: "primary",
        state: "editable" as const,
        status: { effectiveTier: tier, configuredTier: tier } as never,
      },
    ]),
  );

// Fork: FORK.md, "Telemetry off by default".
it.each(["off", "minimal"] as const)(
  "(fork) says what the computer's own telemetry level is, with nothing locking it: %s",
  async (tier) => {
    using _hosts = reportTier(tier);
    await using _screen = await render(<WelcomePage environmentId={primaryId} onDone={() => {}} />);
    expect(pageText().includes("Telemetry is off on this computer.")).toBe(tier === "off");
    expect(pageText().includes("collects pseudonymous product usage data")).toBe(tier !== "off");
  },
);
