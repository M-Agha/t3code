/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. FORK.md, "Translation". */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { COARSE_POINTER_BUTTON_TARGETS } from "../../lib/touchTargets";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import {
  ago,
  type CatchUpModel,
  type CatchUpPart,
  type CatchUpRow,
  type CatchUpTarget,
  plural,
} from "./catchUp.logic";

/** Rows a panel shows before "and N more", so four full panels fit 1366 x 860 beside the sidebar. */
const SHOWN = { needs: 3, replies: 3, running: 6 } as const;

const MARK = {
  reply: "text-tracker-pick",
  running: "text-muted-foreground",
  silent: "text-warning-foreground",
} as const;

/** The link a target opens; `children` is what it looks like. */
function TargetLink(props: {
  readonly environmentId: EnvironmentId;
  readonly target: CatchUpTarget;
  readonly className?: string;
  readonly "aria-label"?: string;
  readonly children?: ReactNode;
}) {
  const { environmentId, target, ...link } = props;
  return target.kind === "thread" ? (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId, threadId: target.threadId }}
      {...link}
    />
  ) : (
    <Link to="/workflows" search={{ env: environmentId, run: target.runId }} {...link} />
  );
}

function Panel(props: {
  readonly id: string;
  readonly count: number;
  readonly title: string;
  readonly sub?: string | undefined;
  readonly urgent?: boolean;
  readonly children: ReactNode;
}) {
  const heading = useId();
  return (
    <section
      id={props.id}
      aria-labelledby={heading}
      className={cn(
        "flex min-h-0 scroll-mt-16 flex-col rounded-xl border bg-card px-3.5 py-2.5 @3xl/catch-up:overflow-y-auto",
        props.urgent && props.count > 0 ? "border-warning/40" : "border-border/60",
      )}
    >
      <header className="flex items-baseline gap-2 pb-1">
        <h2
          id={heading}
          className="flex items-baseline gap-2 text-sm font-medium text-muted-foreground"
        >
          <span
            className={cn(
              "text-3xl leading-none font-semibold tabular-nums",
              props.count === 0
                ? "text-muted-foreground"
                : props.urgent
                  ? "text-warning-foreground"
                  : "text-foreground",
            )}
          >
            {props.count}
          </span>
          {props.title}
        </h2>
        {props.sub === undefined ? null : (
          <p className="ms-auto text-end text-xs text-muted-foreground">{props.sub}</p>
        )}
      </header>
      {props.children}
    </section>
  );
}

/** The rows, the first `shown` of them until "and N more" is pressed; the rest open in the panel. */
function Rows<Row extends CatchUpRow>(props: {
  readonly rows: ReadonlyArray<Row>;
  readonly shown: number;
  /** What the rest are called, by their number. */
  readonly more: (rest: number) => string;
  readonly children: (row: Row) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rest = props.rows.length - props.shown;
  if (props.rows.length === 0) return null;
  return (
    <ul className="divide-y divide-border/50">
      {(open ? props.rows : props.rows.slice(0, props.shown)).map((row) => (
        <li key={row.key} className="py-1.5">
          {props.children(row)}
        </li>
      ))}
      {rest > 0 ? (
        <li className="py-0.5">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Show fewer" : `and ${rest} more ${props.more(rest)}`}
          </Button>
        </li>
      ) : null}
    </ul>
  );
}

/** What the panel leaves out, each with its number, in one line. */
function LeftOut(props: { readonly parts: ReadonlyArray<CatchUpPart>; readonly lead?: string }) {
  if (props.parts.length === 0) return null;
  return (
    <p className="border-t border-border/50 pt-1.5 text-xs text-muted-foreground first:border-0">
      {props.lead ?? "Not shown: "}
      {props.parts.map((part) => `${part.count} ${part.words}`).join(" · ")}.
    </p>
  );
}

function When(props: {
  readonly at: string | null;
  readonly nowMs: number;
  readonly lead?: string;
}) {
  if (props.at === null) return null;
  return (
    <time dateTime={props.at} className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
      {props.lead}
      {ago(props.at, props.nowMs)}
    </time>
  );
}

/** One line that opens its thread: a mark, the thread's name with what it says, and when. */
function LineRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: CatchUpRow;
  readonly mark: keyof typeof MARK;
  readonly nowMs: number;
  readonly lead?: string;
  /** A short line keeps its whole text beside a cut name, for rows that say little. */
  readonly oneLine?: boolean;
}) {
  const { row } = props;
  return (
    <TargetLink
      environmentId={props.environmentId}
      target={row.target}
      className="flex items-baseline gap-2 rounded-sm text-sm outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @max-md/catch-up:flex-wrap"
    >
      <span className={cn("w-13 shrink-0 text-xs font-medium", MARK[props.mark])}>
        {props.mark}
      </span>
      {props.oneLine ? (
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <b dir={textDirection(row.who)} className="truncate font-medium">
            {row.who}
          </b>
          <span className="shrink-0">{row.line}</span>
        </span>
      ) : (
        <span dir={textDirection(row.who)} className="line-clamp-2 min-w-0 flex-1">
          <b className="font-medium">{row.who}:</b> {row.line}
        </span>
      )}
      <When
        at={row.at}
        nowMs={props.nowMs}
        {...(props.lead === undefined ? {} : { lead: props.lead })}
      />
    </TargetLink>
  );
}

function NeedRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: CatchUpRow;
  readonly nowMs: number;
}) {
  const { row } = props;
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <b dir={textDirection(row.who)} className="max-w-full truncate font-medium">
            {row.who}
          </b>
          <When at={row.at} nowMs={props.nowMs} />
        </p>
        <p dir={textDirection(row.line)} className="line-clamp-2 text-sm">
          {row.line}
        </p>
      </div>
      <Button
        size="xs"
        variant="outline"
        aria-label={`Open ${row.who}`}
        render={<TargetLink environmentId={props.environmentId} target={row.target} />}
      >
        Open
      </Button>
    </div>
  );
}

/** The four counts of a narrow page, each a jump to its panel. */
function Counts(props: {
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly count: number;
    readonly words: string;
  }>;
  readonly onJump: (id: string) => void;
}) {
  return (
    <nav
      aria-label="Catch up sections"
      className="sticky top-0 z-10 grid auto-cols-fr grid-flow-col gap-1.5 bg-background py-2 @3xl/catch-up:hidden"
    >
      {props.items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => props.onJump(item.id)}
          className="min-h-[44px] cursor-pointer rounded-lg border border-border/60 px-1 py-1 text-center text-2xs text-muted-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span
            className={cn(
              "block text-xl leading-tight font-semibold tabular-nums",
              item.id === "needs" && item.count > 0 ? "text-warning-foreground" : "text-foreground",
            )}
          >
            {item.count}
          </span>
          {item.words}
        </button>
      ))}
    </nav>
  );
}

export function CatchUpView(props: {
  readonly environmentId: EnvironmentId;
  readonly model: CatchUpModel;
  readonly nowMs: number;
  /** Machines this page does not count, by name. */
  readonly otherMachines: ReadonlyArray<string>;
}) {
  const { environmentId, model, nowMs } = props;
  const page = useRef<HTMLDivElement>(null);
  const prefix = useId();
  const id = (name: string) => `${prefix}${name}`;
  const silent = model.running.filter((row) => row.silent).length;
  const needYou = model.needs.length === 1 ? "needs you" : "need you";
  const row = { environmentId, nowMs };
  return (
    <div
      ref={page}
      className={cn(
        "@container/catch-up min-h-0 flex-1 overflow-y-auto px-(--workspace-gutter-start) pb-3 pointer-coarse:[&_a]:min-h-[44px]",
        COARSE_POINTER_BUTTON_TARGETS,
      )}
    >
      <div className="flex flex-col gap-2.5 @3xl/catch-up:h-full">
        <p role="status" className="sr-only">
          {`${model.needs.length} ${needYou}, ${model.replies.length} finished, ${model.running.length} running.`}
        </p>
        <Counts
          items={[
            { id: "needs", count: model.needs.length, words: needYou },
            { id: "finished", count: model.replies.length, words: "finished" },
            { id: "running", count: model.running.length, words: "running" },
          ]}
          onJump={(name) =>
            page.current
              ?.querySelector(`#${CSS.escape(id(name))}`)
              ?.scrollIntoView({ block: "start" })
          }
        />
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 @3xl/catch-up:grid-cols-2 @3xl/catch-up:grid-rows-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Panel id={id("needs")} count={model.needs.length} title={needYou} urgent>
            <Rows rows={model.needs} shown={SHOWN.needs} more={() => "waiting"}>
              {(need) => <NeedRow row={need} {...row} />}
            </Rows>
            <LeftOut parts={model.needsLeftOut} />
          </Panel>
          <Panel id={id("finished")} count={model.replies.length} title="finished">
            <Rows
              rows={model.replies}
              shown={SHOWN.replies}
              more={(rest) => (rest === 1 ? "reply" : "replies")}
            >
              {(reply) => <LineRow row={reply} mark="reply" {...row} />}
            </Rows>
            <LeftOut parts={model.finishedLeftOut} />
          </Panel>
          <Panel
            id={id("running")}
            count={model.running.length}
            title="running"
            sub={silent > 0 ? `${plural(silent, "thread")} silent over 15 min` : undefined}
          >
            <Rows rows={model.running} shown={SHOWN.running} more={() => "running"}>
              {(one) => (
                <LineRow
                  row={one}
                  mark={one.silent ? "silent" : "running"}
                  lead="moved "
                  oneLine
                  {...row}
                />
              )}
            </Rows>
            <LeftOut parts={model.runningLeftOut} lead="Also: " />
          </Panel>
        </div>
        {props.otherMachines.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            Not in these counts: {props.otherMachines.join(", ")}.
          </p>
        ) : null}
      </div>
    </div>
  );
}
