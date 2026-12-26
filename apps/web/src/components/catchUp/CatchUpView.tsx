/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. FORK.md, "Translation". */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useId, useRef, useState } from "react";

import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import { cn } from "../../lib/utils";
import { COARSE_POINTER_BUTTON_TARGETS } from "../../lib/touchTargets";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import {
  ago,
  type CatchUpDecidedRow,
  type CatchUpMergedRow,
  type CatchUpModel,
  type CatchUpNeed,
  type CatchUpPart,
  type CatchUpRow,
  type CatchUpTarget,
  plural,
} from "./catchUp.logic";
import { type CatchUpPress, undoPressed, usePressedActions } from "./pressedActions";

/** Rows a panel shows before "and N more", so four full panels fit 1366 x 860 beside the sidebar. */
const SHOWN = { needs: 3, finished: 6, replies: 3, decided: 4, running: 6 } as const;

const MARK = {
  merged: "text-tracker-draft",
  vetoed: "text-destructive-foreground",
  reply: "text-tracker-pick",
  running: "text-muted-foreground",
  silent: "text-warning-foreground",
} as const;

/** Sends a press after its Undo; null for a connection that may not. */
const PressContext = createContext<((press: CatchUpPress) => void) | null>(null);

/** Its panel may be full, so what was just opened would start below the fold. */
const showWhole = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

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
      {...(target.messageId === undefined ? {} : { search: { message: target.messageId } })}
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
          tabIndex={-1}
          className="flex items-baseline gap-2 text-sm font-medium text-muted-foreground outline-hidden"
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

/** Puts a ghost button's words, not its padding, on the panel's text edge. */
const TEXT_EDGE = "-ms-2";

/** The rows, the first `shown` of them until "and N more" is pressed; the rest open in the panel. */
function Rows<Row extends { readonly key: string }>(props: {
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
        <li key={row.key} className="py-1">
          {props.children(row)}
        </li>
      ))}
      {rest > 0 ? (
        <li className="py-0.5">
          <Button
            size="xs"
            variant="ghost-muted"
            className={TEXT_EDGE}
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

/** The open questions that are not the owner's: one number, and why each is not once opened. */
function NotYours(props: { readonly parts: ReadonlyArray<CatchUpPart> }) {
  const [open, setOpen] = useState(false);
  const total = props.parts.reduce((sum, part) => sum + part.count, 0);
  if (total === 0) return null;
  return (
    <>
      <Button
        size="xs"
        variant="ghost-muted"
        className={cn("self-start", TEXT_EDGE)}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {total === 1
          ? "1 other open question is not yours"
          : `${total} other open questions are not yours`}
      </Button>
      {open ? (
        <div ref={showWhole}>
          <LeftOut parts={props.parts} lead={total === 1 ? "That is " : "They are "} />
        </div>
      ) : null}
    </>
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

function Mark(props: { readonly is: keyof typeof MARK }) {
  return (
    <span className={cn("w-13 shrink-0 text-xs font-medium", MARK[props.is])}>{props.is}</span>
  );
}

const ROW_LINK =
  "flex items-baseline gap-2 rounded-sm text-sm outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @max-md/catch-up:flex-wrap";

function MergedRow(props: { readonly row: CatchUpMergedRow; readonly nowMs: number }) {
  const { row } = props;
  const openInApp = useOpenChangeRequestLink();
  return (
    <a
      href={row.url}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => openInApp(event, row.url)}
      className={ROW_LINK}
    >
      <Mark is="merged" />
      <span dir={textDirection(row.line)} className="line-clamp-2 min-w-0 flex-1">
        {row.line}
      </span>
      <When at={row.at} nowMs={props.nowMs} />
    </a>
  );
}

/** One line that opens its thread: a mark, the thread's name with what it says, and when. */
function LineRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: CatchUpRow;
  /** None for a row its panel already names. */
  readonly mark?: keyof typeof MARK;
  readonly nowMs: number;
  readonly lead?: string;
  /** A short line keeps its whole text beside a cut name, for rows that say little. */
  readonly oneLine?: boolean;
}) {
  const { row } = props;
  return (
    <TargetLink environmentId={props.environmentId} target={row.target} className={ROW_LINK}>
      {props.mark === undefined ? null : <Mark is={props.mark} />}
      {props.oneLine ? (
        <span className="flex min-w-0 flex-1 items-baseline gap-x-2 @max-md/catch-up:flex-col @max-md/catch-up:items-stretch">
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

/** The pressed button goes, so focus moves on: the next row's first button, else the panel's heading. */
const focusNextRow = (pressed: HTMLElement) => {
  const next = pressed.closest("li")?.nextElementSibling;
  const to =
    next?.querySelector<HTMLElement>("button") ??
    next?.querySelector<HTMLElement>("a") ??
    pressed.closest("section")?.querySelector("h2");
  to?.focus();
};

/** A row's buttons, until one is pressed: then what it sends, with Undo while it can be undone. */
function Buttons(props: { readonly rowKey: string; readonly children: ReactNode }) {
  const pressed = usePressedActions((all) => all.get(props.rowKey));
  if (pressed === undefined) return props.children;
  const undo = (button: HTMLElement) => {
    const row = button.closest("li");
    undoPressed(props.rowKey);
    // The buttons are back once React has drawn the row.
    requestAnimationFrame(() => row?.querySelector("button")?.focus());
  };
  return (
    <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span dir="auto" className="min-w-0 truncate">
        {pressed.sent ? "Sent: " : "Sending: "}
        <b className="font-medium text-foreground">{pressed.says}</b>
      </span>
      {pressed.sent ? null : (
        <Button size="xs" variant="outline" onClick={(event) => undo(event.currentTarget)}>
          Undo
        </Button>
      )}
    </p>
  );
}

const ANSWER = "max-w-full shrink justify-start";

function NeedRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: CatchUpNeed;
  readonly nowMs: number;
}) {
  const { row } = props;
  const press = use(PressContext);
  const open = <TargetLink environmentId={props.environmentId} target={row.target} />;
  const aside = row.blocks === null ? row.about : `holds up: ${row.blocks}`;
  return (
    <>
      <p className="flex items-baseline gap-2 text-sm">
        <b dir={textDirection(row.who)} className="min-w-20 truncate font-medium">
          {row.who}
        </b>
        <When at={row.at} nowMs={props.nowMs} />
        {aside === null ? null : (
          <span dir="auto" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {aside}
          </span>
        )}
      </p>
      <p
        dir={textDirection(row.line)}
        className="line-clamp-2 text-sm @max-md/catch-up:line-clamp-4"
      >
        {row.line}
      </p>
      {row.oneWay ? (
        <p dir="auto" className="truncate text-xs text-muted-foreground">
          Cannot be undone, so read it first. It offers:{" "}
          {row.answers.map((answer) => answer.label).join(", ")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <Buttons rowKey={row.key}>
          {row.oneWay
            ? null
            : row.answers.map((answer, index) =>
                answer.press === null ? (
                  <Button
                    key={answer.label}
                    size="xs"
                    variant="outline"
                    className={ANSWER}
                    render={open}
                  >
                    <span className="truncate">{answer.label}, with a reason…</span>
                  </Button>
                ) : (
                  <Button
                    key={answer.label}
                    size="xs"
                    variant={row.picked && index === 0 ? "default" : "outline"}
                    className={ANSWER}
                    disabled={press === null}
                    title={answer.label}
                    onClick={(event) => {
                      if (press === null || answer.press === null) return;
                      focusNextRow(event.currentTarget);
                      press(answer.press);
                    }}
                  >
                    <span dir="auto" className="truncate">
                      {answer.label}
                    </span>
                  </Button>
                ),
              )}
        </Buttons>
        <Button size="xs" variant="ghost-muted" aria-label={`Read it: ${row.who}`} render={open}>
          Read it
        </Button>
      </div>
    </>
  );
}

/** A choice with its Wrong, which shows the message before it is sent; or an answer to bring back. */
function DecidedRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: CatchUpDecidedRow;
  readonly nowMs: number;
}) {
  const { row, ...rest } = props;
  const { press, message } = row;
  const send = use(PressContext);
  const pressed = usePressedActions((all) => all.has(row.key));
  const [reading, setReading] = useState(false);
  const act = (button: HTMLElement) => {
    if (press === null || send === null) return;
    focusNextRow(button);
    setReading(false);
    send(press);
  };
  return (
    <>
      <div className="flex items-start gap-2 @max-md/catch-up:flex-col">
        <div className="min-w-0 flex-1 @max-md/catch-up:w-full">
          <LineRow row={row} {...(row.vetoed ? { mark: "vetoed" as const } : {})} {...rest} />
        </div>
        {row.wait === null ? null : (
          <p className="max-w-36 shrink-0 text-xs text-muted-foreground @max-md/catch-up:max-w-none">
            {row.wait}
          </p>
        )}
        {press === null ? null : (
          <Buttons rowKey={row.key}>
            <Button
              size="xs"
              variant="outline"
              disabled={send === null}
              aria-label={`${message === null ? "Bring back" : "Wrong"}: ${row.line}`}
              {...(message === null ? {} : { "aria-expanded": reading })}
              onClick={(event) =>
                message === null ? act(event.currentTarget) : setReading(!reading)
              }
            >
              {message === null ? "Bring back" : "Wrong"}
            </Button>
          </Buttons>
        )}
      </div>
      {reading && !pressed && message !== null ? (
        <div ref={showWhole} className="mt-1 rounded-md border border-border/60 p-2 text-xs">
          <p className="text-muted-foreground">This goes to {row.who}:</p>
          <p dir="auto" className="py-1 whitespace-pre-line">
            {message}
          </p>
          <div className="flex gap-1.5">
            <Button size="xs" autoFocus onClick={(event) => act(event.currentTarget)}>
              Send
            </Button>
            <Button size="xs" variant="ghost-muted" onClick={() => setReading(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </>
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
  /** That the page lacks something or is behind, in words. */
  readonly notice: string | null;
  /** Machines this page does not count, by name. */
  readonly otherMachines: ReadonlyArray<string>;
  /** Sends a press after its Undo; null for a connection that may not. */
  readonly press: ((press: CatchUpPress) => void) | null;
}) {
  const { environmentId, model, nowMs } = props;
  const page = useRef<HTMLDivElement>(null);
  const prefix = useId();
  const id = (name: string) => `${prefix}${name}`;
  const silent = model.running.filter((row) => row.silent).length;
  const needYou = model.needs.length === 1 ? "needs you" : "need you";
  const row = { environmentId, nowMs };
  const finished = model.mergedTotal + model.replies.length;
  // Merged work takes the rows the replies leave.
  const mergedShown = SHOWN.finished - Math.min(SHOWN.replies, model.replies.length);
  return (
    <PressContext value={props.press}>
      <div
        ref={page}
        className={cn(
          "@container/catch-up min-h-0 flex-1 overflow-y-auto px-(--workspace-gutter-start) pb-3 pointer-coarse:[&_a]:min-h-[44px]",
          COARSE_POINTER_BUTTON_TARGETS,
        )}
      >
        <div className="flex flex-col gap-2.5 @3xl/catch-up:h-full">
          <p role="status" className="sr-only">
            {`${model.needs.length} ${needYou}, ${finished} finished, ${model.decidedTotal} decided, ${model.running.length} running.`}
          </p>
          <Counts
            items={[
              { id: "needs", count: model.needs.length, words: needYou },
              { id: "finished", count: finished, words: "finished" },
              { id: "decided", count: model.decidedTotal, words: "decided" },
              { id: "running", count: model.running.length, words: "running" },
            ]}
            onJump={(name) =>
              page.current
                ?.querySelector(`#${CSS.escape(id(name))}`)
                ?.scrollIntoView({ block: "start" })
            }
          />
          {props.notice === null ? null : (
            <p role="alert" className="text-sm text-warning-foreground">
              {props.notice}
            </p>
          )}
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 @3xl/catch-up:grid-cols-2 @3xl/catch-up:grid-rows-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Panel id={id("needs")} count={model.needs.length} title={needYou} urgent>
              <Rows rows={model.needs} shown={SHOWN.needs} more={() => "waiting"}>
                {(need) => <NeedRow row={need} {...row} />}
              </Rows>
              <LeftOut parts={model.needsLeftOut} />
              <NotYours parts={model.notYours} />
            </Panel>
            <Panel
              id={id("finished")}
              count={finished}
              title="finished"
              sub={
                model.mergedTotal === 0
                  ? undefined
                  : `${model.mergedTotal} merged (${model.mergedWhere})`
              }
            >
              <Rows rows={model.merged} shown={mergedShown} more={() => "merged"}>
                {(one) => <MergedRow row={one} nowMs={nowMs} />}
              </Rows>
              <Rows
                rows={model.replies}
                shown={SHOWN.replies}
                more={(rest) => (rest === 1 ? "reply" : "replies")}
              >
                {(reply) => <LineRow row={reply} mark="reply" {...row} />}
              </Rows>
              <LeftOut parts={model.finishedLeftOut} />
            </Panel>
            <Panel id={id("decided")} count={model.decidedTotal} title="decided for you">
              <Rows rows={model.decided} shown={SHOWN.decided} more={() => "decided"}>
                {(one) => <DecidedRow row={one} {...row} />}
              </Rows>
              <LeftOut parts={model.decidedLeftOut} lead="Also: " />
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
    </PressContext>
  );
}
