// Fork-only (FORK.md, "The official app"): how About shows a version, and what copying it gives.
import { type ComponentProps, Fragment } from "react";

import { versionToCopy } from "../../forkAppUpdates";

/** A version that stands on one line where it fits, and else breaks after a dot, never in a number. */
export function VersionText({ version }: { readonly version: string }) {
  return (
    <span className="inline-block">
      {version.split(/(?<=\.)/).map((part, index) => (
        // The parts of one version never change places.
        // oxlint-disable-next-line react/no-array-index-key -- a part can be there twice
        <Fragment key={index}>
          <span className="whitespace-nowrap">{part}</span>
          <wbr />
        </Fragment>
      ))}
    </span>
  );
}

/**
 * What upstream's button in `AboutVersionTitle.tsx` renders as, so that its own lines there stay as
 * they are. The text and the click it hands on are upstream's, and are replaced here. The button's
 * `white-space: normal` there is for Safari: under `nowrap` its `<wbr>` breaks nothing.
 */
export function VersionButton({
  version,
  copy,
  ...props
}: ComponentProps<"button"> & {
  readonly version: string;
  readonly copy: (text: string, context: undefined) => void;
}) {
  return (
    <button {...props} type="button" onClick={() => copy(versionToCopy(version), undefined)}>
      <VersionText version={version} />
    </button>
  );
}
