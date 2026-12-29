import { T, Var } from "gt-react";

/**
 * Fork-only (FORK.md, "The official app"): Tundra and upstream's app can show the same screens, so
 * the version line names the app that runs, and these screens' own version when it is another.
 */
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
          , screens <Var>{props.screensVersion}</Var>
        </T>
      )}
    </span>
  );
}
