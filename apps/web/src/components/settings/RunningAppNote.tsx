// Fork-only (FORK.md, "The official app"). Tundra and upstream's app can show the same screens, so
// About names the app that runs, and these screens' own version when it is another.
import { T, Var } from "gt-react";

import { APP_DISPLAY_NAME, APP_VERSION } from "../../branding";
import { VersionText } from "./forkVersion";

export function RunningAppNote(props: {
  readonly appName: string;
  readonly appVersion: string;
  readonly screensVersion: string;
}) {
  return (
    <span className="text-2xs text-muted-foreground">
      {props.appName}
      {props.appVersion === props.screensVersion ? null : (
        <T>
          , screens{" "}
          <Var>
            <VersionText version={props.screensVersion} />
          </Var>
        </T>
      )}
    </span>
  );
}

/** Under the version of upstream's app: whose screens it shows, and where its updates come from. */
export function OfficialAppNote() {
  return (
    <T>
      <Var>{APP_DISPLAY_NAME}</Var> with Tundra's screens{" "}
      <Var>
        <VersionText version={APP_VERSION} />
      </Var>
      <br />
      New versions come with Tundra's own install, not from here.
    </T>
  );
}

/** For a server on another release track, in place of the way to a row upstream's app has not. */
export function OtherTrackNote() {
  return (
    <span className="text-muted-foreground text-xs">
      <T>On another release track. Update it on that machine.</T>
    </span>
  );
}
