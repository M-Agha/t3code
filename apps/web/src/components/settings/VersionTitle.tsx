// Fork-only (FORK.md, "The official app"): the title of About's version row, in place of upstream's
// `AboutVersionTitle.tsx` where the version, or what copying it gives, is ours.
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { APP_DISPLAY_NAME, APP_VERSION } from "../../branding";
import { isElectron } from "../../env";
import { IN_UPSTREAMS_APP, isForkVersion, releaseOf, versionToCopy } from "../../forkAppUpdates";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useRunningAppVersion } from "../../state/desktopUpdate";
import { getDesktopUpdateReleaseUrl } from "../desktopUpdate.logic";
import { Button, InlineButton } from "../ui/button";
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

// Not the repository an app updates from, which a build can set: Nightlies are only at upstream's.
const RELEASES = "pingdotgg/t3code";

/** Upstream's look, but the link opens the Nightly our version stands on, since ours has no release. */
function ForkVersionTitle({ version }: { readonly version: string }) {
  const gt = useGT();
  const messages = useMessages();
  const releaseUrl = getDesktopUpdateReleaseUrl(releaseOf(version), RELEASES);
  const [copiedVersion, setCopiedVersion] = useState<string | null>(null);
  const { copyToClipboard, isCopied: hasCopied } = useCopyToClipboard<string>({
    target: {
      target: "version",
      unavailableMessage: msg("Clipboard API is unavailable while copying version."),
      failureMessage: msg("Failed to copy version to the clipboard."),
    },
    onCopy: setCopiedVersion,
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

  const isCopied = hasCopied && copiedVersion === version;

  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span>
        <T>Version</T>
      </span>
      {/* Our version is longer than a phone is wide, so it wraps. `white-space: normal` is for Safari:
          under `nowrap` the `<wbr>` in VersionText breaks nothing there. */}
      <code className="inline-flex items-center gap-2 text-2xs font-medium [--inline-button-text-align:start] [--inline-button-white-space:normal]">
        {releaseUrl === null ? (
          <VersionText version={version} />
        ) : (
          <SharedTooltipTrigger
            render={
              <InlineButton
                tone="muted"
                className="shrink"
                aria-label={`${version}, ${gt`View release on GitHub`}`}
                render={<a href={releaseUrl} target="_blank" rel="noreferrer noopener" />}
              >
                <VersionText version={version} />
              </InlineButton>
            }
            label={gt`View release on GitHub`}
          />
        )}
        <SharedTooltipTrigger
          render={
            // Unlike upstream's, a finger's 44 px are centred and have room: beside our long version they
            // would reach past the card.
            <Button
              size="icon-micro"
              variant="ghost-muted"
              className="-mt-1 pointer-coarse:ms-1 pointer-coarse:me-3"
              aria-label={isCopied ? gt`Copied` : gt`Copy version ${{ version }}`}
              onClick={() => copyToClipboard(versionToCopy(version), version)}
            />
          }
          label={isCopied ? gt`Copied` : gt`Copy version`}
        >
          {isCopied ? (
            <CheckIcon className="size-3 text-success" />
          ) : (
            <CopyIcon className="size-3" />
          )}
        </SharedTooltipTrigger>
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
