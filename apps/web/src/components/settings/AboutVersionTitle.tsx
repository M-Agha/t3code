import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg, T, useGT, useMessages } from "gt-react";

import { APP_DISPLAY_NAME, APP_VERSION } from "../../branding";
import { isElectron } from "../../env";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useRunningAppVersion } from "../../state/desktopUpdate";
import { InlineButton } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { IN_UPSTREAMS_APP } from "../../forkAppUpdates";
import { VersionButton } from "./forkVersion";
import { RunningAppNote } from "./RunningAppNote";

export function AboutVersionTitle() {
  const gt = useGT();
  const messages = useMessages();
  const version = useRunningAppVersion();
  const { copyToClipboard } = useCopyToClipboard<void>({
    target: {
      target: "version",
      unavailableMessage: msg("Clipboard API is unavailable while copying version."),
      failureMessage: msg("Failed to copy version to the clipboard."),
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not copy version`,
          description: thrownErrorMessage(error, messages),
        }),
      );
    },
  });

  return (
    <span className="inline-flex items-baseline gap-2">
      <span>
        <T>Version</T>
      </span>
      {/* Fork (FORK.md, "Tundra on the phone"): our version is longer than a phone is wide, so it wraps. */}
      <code className="text-2xs font-medium [--inline-button-text-align:start] [--inline-button-white-space:normal]">
        <SharedTooltipTrigger
          render={
            <InlineButton
              render={<VersionButton version={version} copy={copyToClipboard} />}
              tone="muted"
              aria-label={gt`Copy version ${{ version }}`}
              onClick={() => copyToClipboard(version, undefined)}
            >
              {version}
            </InlineButton>
          }
          label={
            <>
              <T>Copy version</T>
            </>
          }
        />
      </code>
      {isElectron && !IN_UPSTREAMS_APP ? (
        <RunningAppNote
          appName={APP_DISPLAY_NAME}
          appVersion={version}
          screensVersion={APP_VERSION}
        />
      ) : null}
    </span>
  );
}
