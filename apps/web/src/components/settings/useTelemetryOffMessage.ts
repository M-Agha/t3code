// Fork (Telemetry off by default): FORK.md, "Telemetry off by default".
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";

import { telemetryFleet } from "~/lib/telemetryFleet";

/** Says that this computer's level is Off, whether or not something locks it there. */
export const useTelemetryOffMessage = (environmentId: EnvironmentId): string | undefined => {
  const gt = useGT();
  const off = useAtomValue(telemetryFleet.hostsAtom).some(
    (host) => host.environmentId === environmentId && host.status?.effectiveTier === "off",
  );
  return off ? gt`Telemetry is off on this computer.` : undefined;
};
