/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. FORK.md, "Translation". */
// Fork (The Messages tab): FORK.md, "Pinned messages".
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadUserMessage } from "@t3tools/contracts/threadDecisions";
import { LegendList } from "@legendapp/list/react";
import { useMessages } from "gt-react";
import { type ReactNode, useDeferredValue, useState } from "react";

import { countUse } from "~/forkUse";
import { useClientSettings } from "~/hooks/useSettings";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useEnvironmentQuery } from "~/state/query";
import { threadUserMessages } from "~/state/threadUserMessages";
import { formatDayAwareTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { isOwnMessage } from "./ownMessages";
import { usePinnedJumpStore } from "./pinnedJumpStore";
import { plural } from "./threadDecisions.logic";
import { markdownPlainText } from "./timelineMinimapItems";

/** A group's name and how many it holds; no number while that is not known. */
export function MessageGroupHeading(props: {
  readonly name: string;
  readonly count: number | null;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-border px-4 pt-3 pb-1.5 text-xs text-muted-foreground">
      <h3 className="font-medium text-foreground/80">{props.name}</h3>
      {props.count === null ? null : <span className="tabular-nums">{props.count}</span>}
    </div>
  );
}

/** What a message without words holds instead. */
const withoutWords = ({ pictures, files }: ThreadUserMessage) =>
  [pictures > 0 && plural(pictures, "picture"), files > 0 && plural(files, "file")]
    .filter((part) => part !== false)
    .join(", ") || "No text";

/** The time stands beside the words, or above them where the panel is narrow: the words are what one looks for. */
function OwnMessageRow(props: {
  readonly message: ThreadUserMessage;
  readonly time: string;
  readonly onShow: () => void;
}) {
  const { message, time } = props;
  const words = markdownPlainText(message.text, { escapeHtml: true }) || message.text.trim();
  return (
    <div className="border-b border-border">
      <button
        type="button"
        className="flex min-h-11 w-full items-baseline gap-2.5 @max-md:flex-col-reverse @max-md:items-stretch @max-md:gap-0.5 border-s-3 border-s-primary py-2.5 ps-3.25 pe-4 text-start text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        aria-label={`Show in the chat: ${words || withoutWords(message)}, by you, ${time}`}
        onClick={props.onShow}
      >
        <span className="min-w-0 flex-1 @max-md:flex-none">
          {words === "" ? (
            <span className="text-muted-foreground">{withoutWords(message)}</span>
          ) : (
            <span dir="auto" className="line-clamp-2 wrap-anywhere">
              {words}
            </span>
          )}
        </span>
        <time
          dateTime={message.createdAt}
          className="shrink-0 text-xs text-muted-foreground tabular-nums"
        >
          {time}
        </time>
      </button>
    </div>
  );
}

const NONE_YET: ReadonlyArray<ThreadUserMessage> = [];

/** The Messages tab: the thread's pins, then every message of the owner's own, each a jump to it. */
export function MessagesTab(props: {
  readonly threadRef: ScopedThreadRef;
  /** The pins' group, which the snapshot has at once; the messages below are read from the server. */
  readonly pins: ReactNode;
}) {
  const { environmentId, threadId } = props.threadRef;
  const query = useEnvironmentQuery(threadUserMessages({ environmentId, input: { threadId } }));
  const own = (query.data?.messages ?? []).filter((message) =>
    isOwnMessage({ ...message, role: "user" }),
  );
  // The first frame has the pins alone, so that the tab opens as fast as it does without the rest.
  const drawn = useDeferredValue(own, NONE_YET);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const m = useMessages();
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const startJump = usePinnedJumpStore((state) => state.start);
  const show = (message: ThreadUserMessage) => {
    countUse("pinned-jump");
    startJump(scopedThreadKey(props.threadRef), message.id);
  };
  return (
    <ScrollArea className="min-h-0 flex-1">
      <div
        ref={(node) =>
          setScrollElement(node?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null)
        }
        className="@container"
      >
        <LegendList<ThreadUserMessage>
          scrollElement={scrollElement}
          data={drawn}
          keyExtractor={(message) => message.id}
          renderItem={({ item }) => (
            <OwnMessageRow
              message={item}
              time={formatDayAwareTimestamp(item.createdAt, timestampFormat, nowMs, undefined, m)}
              onShow={() => show(item)}
            />
          )}
          extraData={{ timestampFormat, nowMs, m }}
          ListHeaderComponent={
            <>
              {props.pins}
              {query.data !== null && own.length === 0 ? null : (
                <MessageGroupHeading
                  name="Yours, newest first"
                  count={query.data === null ? null : own.length}
                />
              )}
              {query.error === null ? null : (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 px-4 py-2 text-xs text-muted-foreground"
                >
                  {query.error}
                  <Button size="xs" variant="outline" onClick={query.refresh}>
                    Try again
                  </Button>
                </div>
              )}
            </>
          }
          // Between one line of words and two, 45 and 65, or 60 and 80 under the time; the font size scales all.
          estimatedItemSize={60}
        />
      </div>
    </ScrollArea>
  );
}
