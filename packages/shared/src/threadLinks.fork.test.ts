import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { describe, expect, it } from "vite-plus/test";

import {
  formatThreadLink,
  hostedThreadLink,
  parseThreadLinkHref,
  threadLinkRefs,
} from "./threadLinks.ts";
import { relabelThreadLinks } from "./threadLinksCopy.ts";

const ref = (environmentId: string, threadId: string) => ({
  environmentId: EnvironmentId.make(environmentId),
  threadId: ThreadId.make(threadId),
});
const local = EnvironmentId.make("local");
const titlesIn =
  (titles: Record<string, Record<string, string>>) =>
  ({ environmentId, threadId }: ScopedThreadRef) =>
    titles[environmentId]?.[threadId];

describe("hosted thread links", () => {
  // Fork (Message links): FORK.md, "Message links".
  it("carries a message id in a v2 and a hosted link, and still reads a link without one", () => {
    const thread = ref("env-1", "thread-1");
    const v2 = formatThreadLink({ ...thread, messageId: "msg:1" });
    expect(v2).toBe("<t3-thread://v2/env-1/thread-1?message=msg%3A1>");
    expect(parseThreadLinkHref(v2.slice(1, -1))).toEqual({ ...thread, messageId: "msg:1" });
    expect(parseThreadLinkHref("t3-thread://v2/env-1/thread-1")).toEqual(thread);

    const hosted = hostedThreadLink({ ...thread, messageId: "item.1" });
    expect(hosted).toBe("https://app.t3.codes/threads/env-1/thread-1?message=item%2E1");
    expect(parseThreadLinkHref(hosted)).toEqual({ ...thread, hosted: true, messageId: "item.1" });
    expect(threadLinkRefs(`See ${hosted} now.`, local)).toEqual([thread]);
    expect(relabelThreadLinks(hosted, local, titlesIn({ "env-1": { "thread-1": "Build" } }))).toBe(
      "[Build](t3-thread://v2/env-1/thread-1?message=item%2E1)",
    );

    // A self-hosted app's link, and the in-app route: `?message=` is the one query read.
    const origin = "https://t3.example.com:8443";
    const origins = [origin];
    const selfHosted = hostedThreadLink({ ...thread, messageId: "m:1" }, origin);
    expect(selfHosted).toBe(`${origin}/threads/env-1/thread-1?message=m%3A1`);
    expect(parseThreadLinkHref(selfHosted, origins)).toEqual({
      ...thread,
      hosted: true,
      messageId: "m:1",
    });
    expect(parseThreadLinkHref(`${origin}/env-1/thread-1?message=m1`, origins)).toEqual({
      ...thread,
      hosted: true,
      messageId: "m1",
    });
    expect(parseThreadLinkHref(`${origin}/env-1/thread-1?message=m1&x=1`, origins)).toBeNull();
  });

  it("refuses a v2 message tail holding another query, a fragment, a second `?`, or an empty, blank or undecodable id, as the hosted form does", () => {
    for (const tail of ["m1&x=1", "m1#frag", "a?message=b", "", "%20", "%E0%A4%A"]) {
      expect(parseThreadLinkHref(`t3-thread://v2/env-1/thread-1?message=${tail}`)).toBeNull();
      expect(
        parseThreadLinkHref(`https://app.t3.codes/threads/env-1/thread-1?message=${tail}`),
      ).toBeNull();
    }
  });

  it("escapes a v2 message id as a hosted segment, so a `)` keeps its Markdown link whole", () => {
    const thread = ref("env-1", "thread-1");
    const link = formatThreadLink({ ...thread, messageId: "a)b.c(" }, "Title");
    expect(link).toBe("[Title](t3-thread://v2/env-1/thread-1?message=a%29b%2Ec%28)");
    expect(threadLinkRefs(link, local)).toEqual([thread]);
    expect(parseThreadLinkHref(link.slice("[Title](".length, -1))).toEqual({
      ...thread,
      messageId: "a)b.c(",
    });
  });
});
