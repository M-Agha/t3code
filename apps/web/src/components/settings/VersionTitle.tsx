// Fork-only (FORK.md, "The official app"): the title of About's version row, in place of upstream's
// `AboutVersionTitle.tsx` where the version, or what copying it gives, is ours.
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg, T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { APP_DISPLAY_NAME, APP_VERSION } from "../../branding";
import { isElectron } from "../../env";
import { IN_UPSTREAMS_APP, isForkVersion, versionToCopy } from "../../forkAppUpdates";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useRunningAppVersion } from "../../state/desktopUpdate";
import { InlineButton } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { VersionText } from "./forkVersion";
import { RunningAppNote } from "./RunningAppNote";

/** Ours, or `upstream`'s own title for a version that is not ours. */
export function VersionTitle({ upstream }: { readonly upstream: ReactNode }) {
  const version = useRunningAppVersion();
  // Upstream's copies the version alone, and a report from upstream's app needs the screens' too.
  return isForkVersion(version) || IN_UPSTREAMS_APP ? (
    <ForkVersionTitle version={version} />
  ) : (
    upstream
  );
}

function ForkVersionTitle({ version }: { readonly version: string }) {
  const gt = useGT();
  const messages = useMessages();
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
      {/* Our version is longer than a phone is wide, so it wraps. `white-space: normal` is for Safari:
          under `nowrap` the `<wbr>` in VersionText breaks nothing there. */}
      <code className="text-2xs font-medium [--inline-button-text-align:start] [--inline-button-white-space:normal]">
        <SharedTooltipTrigger
          render={
            <InlineButton
              tone="muted"
              aria-label={gt`Copy version ${{ version }}`}
              onClick={() => copyToClipboard(versionToCopy(version), undefined)}
            >
              <VersionText version={version} />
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
