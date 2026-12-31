// Fork-only (FORK.md, "The official app"): how About shows a version.
import { Fragment } from "react";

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
